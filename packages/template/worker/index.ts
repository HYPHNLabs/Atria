// The site's only server code. Static assets are served by Cloudflare
// directly; this Worker runs first only for:
//   POST /api/forms/:id    replacement for WordPress form plugins
//   /feed/, /comments/feed/ the old feed URLs, served with the RSS type
//   /?s=…                  old WordPress search links → /search/?q=…
//
// Configuration (wrangler.jsonc vars and secrets; written by Atria from the
// features plan, values the owner provides):
//   FORM_ROUTES           JSON { "<form id>": "inbox@example.com" }
//   FORM_FROM             sender address (must be on the site's domain)
//   FORM_DRY_RUN          "1": answer with what would be sent, send nothing
//   SEND_EMAIL            Cloudflare Email Routing binding, or
//   RESEND_API_KEY        secret, to send through Resend instead
//   TURNSTILE_SECRET_KEY  secret; pairs with PUBLIC_TURNSTILE_SITE_KEY at build
import { EmailMessage } from 'cloudflare:email';

interface Env {
  ASSETS: { fetch: (req: Request | string) => Promise<Response> };
  FORM_ROUTES?: string;
  FORM_FROM?: string;
  FORM_DRY_RUN?: string;
  SEND_EMAIL?: { send: (m: EmailMessage) => Promise<void> };
  RESEND_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  STAGING?: string; // "1" on the staging environment: keep it out of search engines
}

const rss = async (env: Env, req: Request, asset: string) => {
  const res = await env.ASSETS.fetch(new URL(asset, req.url).toString());
  if (!res.ok) return res;
  return new Response(res.body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=600' } });
};

const EMPTY_RSS = (origin: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Comments</title><link>${origin}/</link><description>Comments are closed.</description></channel></rss>\n`;

/** A plain-text email as raw MIME (what Email Routing's send() expects). */
function mime(from: string, to: string, replyTo: string | null, subject: string, text: string) {
  const id = `<${crypto.randomUUID()}@${from.split('@')[1] ?? 'atria'}>`;
  return [`From: ${from}`, `To: ${to}`, replyTo ? `Reply-To: ${replyTo}` : null, `Subject: ${subject}`, `Message-ID: ${id}`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text]
    .filter((l) => l !== null)
    .join('\r\n');
}

async function handleForm(req: Request, env: Env, id: string): Promise<Response> {
  const data = await req.formData();
  const back = String(data.get('_atria_return') ?? '/');
  const wantsJson = (req.headers.get('accept') ?? '').includes('application/json');
  const done = (status: 'sent' | 'error', detail?: unknown) =>
    wantsJson ? Response.json({ status, detail }, { status: status === 'sent' ? 200 : 400 }) : Response.redirect(new URL(`${back}?form=${status}`, req.url).toString(), 303);

  // Honeypot: real people leave it empty.
  if (String(data.get('_atria_hp') ?? '')) return done('sent');

  if (env.TURNSTILE_SECRET_KEY) {
    const token = String(data.get('cf-turnstile-response') ?? '');
    const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: req.headers.get('cf-connecting-ip') ?? '' }),
    });
    if (!((await check.json()) as { success: boolean }).success) return done('error', 'spam check failed');
  }

  const routes = JSON.parse(env.FORM_ROUTES || '{}') as Record<string, string>;
  const to = routes[id];
  const fields = [...data.entries()].filter(([k]) => !k.startsWith('_') && k !== 'cf-turnstile-response');
  const text = fields.map(([k, v]) => `${k}: ${v}`).join('\n');
  const replyTo = (fields.find(([k]) => /mail/i.test(k))?.[1] as string | undefined) ?? null;
  const from = env.FORM_FROM ?? `forms@${new URL(req.url).hostname}`;
  const subject = `New message from ${new URL(req.url).hostname} (${id})`;

  if (env.FORM_DRY_RUN === '1') return Response.json({ dryRun: true, to: to ?? null, from, replyTo, subject, text });
  if (!to || (!env.SEND_EMAIL && !env.RESEND_API_KEY)) {
    // Delivery not set up yet: say so, never pretend a message was sent.
    return new Response('This form is not connected yet. Please contact the site owner directly.', { status: 503 });
  }
  if (env.SEND_EMAIL) {
    await env.SEND_EMAIL.send(new EmailMessage(from, to, mime(from, to, replyTo, subject, text)));
    return done('sent');
  }
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from, to, reply_to: replyTo ?? undefined, subject, text }),
  });
  return done(sent.ok ? 'sent' : 'error');
}

/** Staging copies must never compete with the live site in Google. */
function noindex(res: Response): Response {
  const out = new Response(res.body, res);
  out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return out;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (env.STAGING === '1') {
      if (new URL(req.url).pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain', 'X-Robots-Tag': 'noindex' } });
      return noindex(await route(req, env));
    }
    return route(req, env);
  },
};

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const form = url.pathname.match(/^\/api\/forms\/([\w-]+)\/?$/);
  if (form) {
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
    return handleForm(req, env, form[1]);
  }
  if (url.pathname === '/' && url.searchParams.has('s')) return Response.redirect(new URL(`/search/?q=${encodeURIComponent(url.searchParams.get('s') ?? '')}`, url).toString(), 301);
  if (url.pathname === '/feed/' || url.pathname === '/feed') return rss(env, req, '/feed.xml');
  if (url.pathname === '/comments/feed/') return new Response(EMPTY_RSS(url.origin), { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
  return env.ASSETS.fetch(req);
}
