// HTTP routing for the whole service. Both public hostnames reach this one
// process through the Cloudflare Tunnel:
//   POST /mcp                               remote MCP (Streamable HTTP, stateless)
//   POST /api/audit                         website form: {url, turnstileToken} -> {id, ...}
//   GET  /api/audit/:id                     status, summary and report link
//   GET  /r/:id                             the HTML report (noindex)
//   GET  /health                            liveness and queue depth
//   GET  /.well-known/openai-apps-challenge OpenAI domain verification token
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Config } from './config.ts';
import type { Log } from './log.ts';
import { createMcpServer } from './mcp.ts';
import { ServiceError, type AuditService } from './service.ts';
import { isAuditId } from './store.ts';
import { verifyTurnstile } from './turnstile.ts';

export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const API_BODY_LIMIT = 16 * 1024;
const MCP_BODY_LIMIT = 1024 * 1024;

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
// The report is self-contained: inline styles and one inline script, no external requests.
const REPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string | number> = {}) {
  if (res.headersSent) return void res.end();
  res.writeHead(status, { ...BASE_HEADERS, 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}
const json = (res: ServerResponse, status: number, data: unknown, headers: Record<string, string | number> = {}) =>
  send(res, status, JSON.stringify(data), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
const errorJson = (res: ServerResponse, status: number, code: string, message: string, headers: Record<string, string | number> = {}) =>
  json(res, status, { error: { code, message } }, headers);

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'too_large', 'Request body too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'unsupported_media_type', 'Send JSON with Content-Type: application/json.');
  try {
    return JSON.parse(await readBody(req, limit));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'invalid_json', 'The request body is not valid JSON.');
  }
}

export function clientIp(req: IncomingMessage, config: Config): string {
  if (config.trustCloudflare) {
    const cf = req.headers['cf-connecting-ip'];
    if (typeof cf === 'string' && cf.length < 64) return cf;
  }
  return req.socket.remoteAddress ?? 'unknown';
}

function cors(req: IncomingMessage, config: Config): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin || !config.corsOrigins.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

const NOT_FOUND_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Report not found</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:15vh auto;padding:0 1rem;color:#111}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}a{color:#9cf}}</style></head>
<body><h1>Report not found</h1><p>This audit report does not exist or has expired. Reports are deleted after a set number of days.</p><p><a href="https://atria.hyphnlabs.com">Run a new audit</a></p></body></html>`;

export function createApp(service: AuditService, config: Config, log: Log): Server {
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const ip = clientIp(req, config);

    if (path === '/health' && method === 'GET')
      return json(res, 200, { ok: true, version: VERSION, queue: { running: service.queue.running !== null, waiting: service.queue.length }, stored: service.store.size });

    if (path === '/.well-known/openai-apps-challenge' && method === 'GET') {
      if (!config.openaiChallenge) return send(res, 404, 'Not found', { 'content-type': 'text/plain; charset=utf-8' });
      return send(res, 200, config.openaiChallenge, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    }

    if (path === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /\n', { 'content-type': 'text/plain; charset=utf-8' });

    if (path === '/' && method === 'GET')
      return send(res, 200, 'Atria audit service. MCP endpoint: /mcp. Website: https://atria.hyphnlabs.com\n', { 'content-type': 'text/plain; charset=utf-8' });

    if (path === '/mcp') {
      if (method !== 'POST') return errorJson(res, 405, 'method_not_allowed', 'This MCP server is stateless: send JSON-RPC with POST.', { allow: 'POST' });
      const raw = await readBody(req, MCP_BODY_LIMIT);
      const body: unknown = raw ? JSON.parse(raw) : undefined;
      const server = createMcpServer(service, ip, VERSION);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
      return;
    }

    if (path.startsWith('/api/')) {
      const h = cors(req, config);
      if (method === 'OPTIONS') return send(res, 204, '', h);

      if (path === '/api/audit') {
        if (method !== 'POST') return errorJson(res, 405, 'method_not_allowed', 'Use POST.', { allow: 'POST', ...h });
        const body = (await readJson(req, API_BODY_LIMIT)) as { url?: unknown; turnstileToken?: unknown } | null;
        const target = typeof body?.url === 'string' ? body.url : '';
        const token = typeof body?.turnstileToken === 'string' ? body.turnstileToken : '';
        if (!target) return errorJson(res, 400, 'invalid_url', 'Give the address of a website, for example https://example.com.', h);
        if (config.turnstileSecret) {
          const check = await verifyTurnstile(token, { secret: config.turnstileSecret, verifyUrl: config.turnstileVerifyUrl, remoteIp: config.trustCloudflare ? ip : null });
          if (!check.ok) {
            log('api.turnstile_failed', { codes: check.codes });
            if (check.codes.includes('verify-unavailable')) return errorJson(res, 503, 'turnstile_unavailable', 'Could not check the anti-spam challenge. Try again in a minute.', h);
            return errorJson(res, 403, 'turnstile_failed', 'The anti-spam check failed or expired. Reload the page and try again.', h);
          }
        } else if (!config.turnstileDisabled) {
          return errorJson(res, 503, 'turnstile_not_configured', 'The audit form is not available right now.', h);
        }
        const { record, reused } = await service.request(target, 'web', ip);
        const v = service.view(record);
        return json(res, 202, { id: v.id, status: v.status, position: v.position, reused, statusUrl: `${config.publicBaseUrl}/api/audit/${v.id}` }, h);
      }

      const m = path.match(/^\/api\/audit\/([^/]+)$/);
      if (m) {
        if (method !== 'GET') return errorJson(res, 405, 'method_not_allowed', 'Use GET.', { allow: 'GET', ...h });
        service.allowRead(ip);
        const rec = isAuditId(m[1]) ? service.store.get(m[1]) : null;
        if (!rec) return errorJson(res, 404, 'not_found', 'No audit with that id. It may have expired.', h);
        const v = service.view(rec);
        return json(res, 200, { id: v.id, site: v.site, status: v.status, position: v.position, summary: v.summary, reportUrl: v.reportUrl, error: v.error, createdAt: v.createdAt, finishedAt: v.finishedAt, expiresAt: v.expiresAt }, h);
      }
      return errorJson(res, 404, 'not_found', 'Unknown API route.', h);
    }

    const r = path.match(/^\/r\/([^/]+)\/?$/);
    if (r && method === 'GET') {
      service.allowRead(ip);
      const html = isAuditId(r[1]) ? await service.store.readReport(r[1]) : null;
      if (!html) return send(res, 404, NOT_FOUND_PAGE, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      return send(res, 200, html, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': REPORT_CSP, 'cache-control': 'private, max-age=300', 'x-frame-options': 'DENY' });
    }

    return errorJson(res, 404, 'not_found', 'Not found.');
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const h = req.url?.startsWith('/api/') ? cors(req, config) : {};
      if (err instanceof ServiceError) {
        const extra: Record<string, string | number> = err.retryAfterSec ? { 'retry-after': err.retryAfterSec } : {};
        return errorJson(res, err.status, err.code, err.message, { ...h, ...extra });
      }
      if (err instanceof HttpError) return errorJson(res, err.status, err.code, err.message, h);
      if (err instanceof SyntaxError) return errorJson(res, 400, 'invalid_json', 'The request body is not valid JSON.', h);
      log('http.error', { path: (req.url ?? '').split('?')[0].slice(0, 100), error: String(err).slice(0, 200) });
      errorJson(res, 500, 'internal', 'Something went wrong. Try again later.', h);
    });
  });
  server.requestTimeout = 150_000;
  server.headersTimeout = 20_000;
  return server;
}
