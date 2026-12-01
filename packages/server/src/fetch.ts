// The fetch the engine uses while this service runs an audit. On top of the
// engine's own behaviour (one redirect hop at a time, robots.txt, retries):
//   - every hop passes the SSRF guard, before the request and at connect time;
//   - text bodies are read up to a size cap, other bodies are discarded;
//   - each audit has a request budget and can be cancelled as a whole.
import { Agent, fetch as undiciFetch } from 'undici';
import { assertPublicUrl, guardedLookup, type GuardOptions } from './ssrf.ts';

export class AuditLimitError extends Error {
  readonly code = 'audit_limit';
}

export type JobFetchOptions = GuardOptions & {
  maxResponseBytes: number;
  maxRequests: number;
  requestTimeoutMs: number;
  signal: AbortSignal;
};

let sharedAgent: { key: string; agent: Agent } | null = null;
function agentFor(opts: GuardOptions): Agent {
  const key = opts.allowPrivate ? 'open' : 'guarded';
  if (sharedAgent?.key !== key) {
    sharedAgent = {
      key,
      agent: new Agent({
        connect: { lookup: guardedLookup(opts) as never, timeout: 10_000 },
        connections: 8,
        maxResponseSize: -1,
      }),
    };
  }
  return sharedAgent.agent;
}

const TEXT = /text|json|xml|javascript/;

async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new AuditLimitError(`response larger than ${max} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export type JobFetch = ((url: string, init: RequestInit) => Promise<Response>) & { requests: () => number };

export function createJobFetch(opts: JobFetchOptions): JobFetch {
  let count = 0;
  const agent = agentFor(opts);
  const fn = async (url: string, init: RequestInit): Promise<Response> => {
    if (opts.signal.aborted) throw new AuditLimitError('audit cancelled');
    if (++count > opts.maxRequests) throw new AuditLimitError(`request budget of ${opts.maxRequests} used up`);
    await assertPublicUrl(url, opts);
    const signals = [opts.signal, AbortSignal.timeout(opts.requestTimeoutMs)];
    if (init.signal) signals.push(init.signal);
    const res = await undiciFetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: init.headers as Record<string, string>,
      signal: AbortSignal.any(signals),
      dispatcher: agent,
    });
    const headers = new Headers(res.headers as unknown as Headers);
    const type = headers.get('content-type') ?? '';
    const declared = Number(headers.get('content-length'));
    const nullBody = res.status === 204 || res.status === 304 || (res.status >= 300 && res.status < 400);
    if (nullBody || !res.body) {
      await res.body?.cancel();
      return new Response(null, { status: res.status, headers });
    }
    if (type && !TEXT.test(type)) {
      // Images, PDFs and the like: the audit only needs the headers.
      await res.body.cancel();
      return new Response('', { status: res.status, headers });
    }
    if (Number.isFinite(declared) && declared > opts.maxResponseBytes) {
      await res.body.cancel();
      throw new AuditLimitError(`response larger than ${opts.maxResponseBytes} bytes`);
    }
    const bytes = await readCapped(res.body as ReadableStream<Uint8Array>, opts.maxResponseBytes);
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(bytes as Uint8Array<ArrayBuffer>, { status: res.status, headers });
  };
  return Object.assign(fn, { requests: () => count });
}
