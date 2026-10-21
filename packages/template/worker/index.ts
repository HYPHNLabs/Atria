// The site's only server code. Static assets are served by Cloudflare
// directly; this Worker runs first only for:
//   POST /api/forms/:id   replacement for WordPress form plugins
//   /feed/, /comments/feed/  the old feed URLs, served with the RSS type
//
// Form delivery settings (parked during intake until the owner provides them):
//   FORM_TO               destination address (required to deliver)
//   RESEND_API_KEY        delivery via Resend; or bind SEND_EMAIL (Email Routing)
//   TURNSTILE_SECRET_KEY  spam protection (pairs with PUBLIC_TURNSTILE_SITE_KEY)
interface Env {
  ASSETS: { fetch: (req: Request | string) => Promise<Response> };
  FORM_TO?: string;
  FORM_FROM?: string;
  RESEND_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
}

const rss = async (env: Env, req: Request, asset: string) => {
  const res = await env.ASSETS.fetch(new URL(asset, req.url).toString());
  if (!res.ok) return res;
  return new Response(res.body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=600' } });
};

const EMPTY_RSS = (origin: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Comments</title><link>${origin}/</link><description>Comments are closed.</description></channel></rss>\n`;

async function handleForm(req: Request, env: Env, id: string): Promise<Response> {
  const data = await req.formData();
  const back = String(data.get('_atria_return') ?? '/');
  const done = (status: 'sent' | 'error', code = 303) => Response.redirect(new URL(`${back}?form=${status}`, req.url).toString(), code);

  if (env.TURNSTILE_SECRET_KEY) {
    const token = String(data.get('cf-turnstile-response') ?? '');
    const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: req.headers.get('cf-connecting-ip') ?? '' }),
    });
    if (!((await check.json()) as { success: boolean }).success) return done('error');
  }
  if (!env.FORM_TO || !env.RESEND_API_KEY) {
    // Delivery was parked at intake: never pretend a message was sent.
    return new Response('This form is not connected yet. Please email the site owner directly.', { status: 503 });
  }
  const fields = [...data.entries()].filter(([k]) => !k.startsWith('_') && k !== 'cf-turnstile-response');
  const text = fields.map(([k, v]) => `${k}: ${v}`).join('\n');
  const replyTo = fields.find(([k]) => /mail/i.test(k))?.[1];
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.FORM_FROM ?? 'forms@atria.hyphnlabs.com', to: env.FORM_TO, reply_to: replyTo ? String(replyTo) : undefined, subject: `New ${id} submission`, text }),
  });
  return done(sent.ok ? 'sent' : 'error');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const form = url.pathname.match(/^\/api\/forms\/([\w-]+)\/?$/);
    if (form) {
      if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
      return handleForm(req, env, form[1]);
    }
    if (url.pathname === '/feed/' || url.pathname === '/feed') return rss(env, req, '/feed.xml');
    if (url.pathname === '/comments/feed/') return new Response(EMPTY_RSS(url.origin), { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
    return env.ASSETS.fetch(req);
  },
};
