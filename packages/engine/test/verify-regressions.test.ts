// Integration test (needs network): proves the verifier catches seeded
// regressions. A local proxy serves a real site you have already audited with
// deliberate breakage; the verifier must flag each one and pass nothing.
//
//   ATRIA_IT_SITE=https://example.com \
//   ATRIA_IT_PAGES=/contact/,/about/,/some-post/,/privacy-policy/ \
//   node --test test/verify-regressions.test.ts
//
// ATRIA_IT_PAGES lists four existing pages: the one to remove, the one to
// retitle, the one to give a staging canonical, and the one to redirect home.
// The site's baseline must already exist in .atria/<host> at the repo root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runVerify } from '../src/verify/index.ts';
import { loadManifest, workspaceFor } from '../src/workspace.ts';

const UPSTREAM = (process.env.ATRIA_IT_SITE ?? '').replace(/\/$/, '');
const HOST = UPSTREAM ? new URL(UPSTREAM).host : '';
const [missingPage, retitled, stagingCanonical, redirectedHome] = (process.env.ATRIA_IT_PAGES ?? '').split(',');
const BREAK = { missingPage, retitled, stagingCanonical, redirectedHome };
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('verifier flags every seeded regression', { skip: !UPSTREAM || !redirectedHome, timeout: 600_000 }, async () => {
  // Work on a copy of the real baseline so the test never mutates it.
  const home = await mkdtemp(join(tmpdir(), 'atria-it-'));
  await cp(resolve('../../.atria', HOST), join(home, HOST), { recursive: true });
  const ws = workspaceFor(UPSTREAM, home);
  const manifest = await loadManifest(ws, UPSTREAM);

  let brokenImage = '';
  const server = createServer(async (req, res) => {
    const path = req.url ?? '/';
    if (path === BREAK.missingPage) return res.writeHead(404).end('gone');
    if (path === BREAK.redirectedHome) return res.writeHead(302, { location: '/' }).end();
    if (path === '/robots.txt') return res.writeHead(200, { 'content-type': 'text/plain' }).end('User-agent: *\nDisallow: /\n');
    if (brokenImage && path === brokenImage) return res.writeHead(404).end();
    const up = await fetch(UPSTREAM + path, { redirect: 'manual', headers: { 'user-agent': 'AtriaBot/0.1 (test proxy)' } });
    // Soft 404: unknown URLs answer 200 with the homepage.
    if (up.status === 404) {
      const homeHtml = await (await fetch(UPSTREAM + '/')).text();
      return res.writeHead(200, { 'content-type': 'text/html' }).end(homeHtml);
    }
    const type = up.headers.get('content-type') ?? '';
    const headers: Record<string, string> = { 'content-type': type };
    if (up.headers.get('location')) headers.location = up.headers.get('location')!;
    let body: string | Buffer = type.includes('html') || type.includes('xml') || type.includes('text') ? await up.text() : Buffer.from(await up.arrayBuffer());
    if (typeof body === 'string' && path === BREAK.retitled) {
      body = body.replace(/<title>[^<]*<\/title>/, '<title>About</title>').replace(/<meta name="description"[^>]*>/, '');
    }
    if (typeof body === 'string' && path === BREAK.stagingCanonical) {
      body = body.replace(new RegExp(`<link rel="canonical" href="https?://${escapeRe(HOST)}`), '<link rel="canonical" href="https://staging.example.workers.dev');
    }
    res.writeHead(up.status, headers).end(body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const candidate = `http://127.0.0.1:${port}`;

  // Break one image the about page shows.
  const { readJson } = await import('../src/workspace.ts');
  const about = await readJson<{ snapshot: { images: { src: string }[] } }>(join(ws.baselineDir, 'pages', 'about.json'));
  brokenImage = new URL(about.snapshot.images[0].src).pathname;

  try {
    const result = await runVerify(ws, manifest, { candidate, tier: 'refresh', screenshots: false, log: () => {} });
    const has = (kind: string, path?: string) => result.unapproved.some((d) => d.kind === kind && (!path || d.path === path));
    assert.ok(has('page-missing', BREAK.missingPage), 'missing page');
    assert.ok(has('title', BREAK.retitled), 'changed title');
    assert.ok(has('description', BREAK.retitled), 'dropped meta description');
    assert.ok(has('canonical-host', BREAK.stagingCanonical), 'staging canonical');
    assert.ok(has('url-moved', BREAK.redirectedHome), 'page redirected to home');
    assert.ok(has('redirect-status', BREAK.redirectedHome), 'temporary (302) redirect');
    assert.ok(has('robots-txt'), 'robots.txt blocks crawling');
    assert.ok(has('soft-404'), 'soft 404');
    assert.ok(has('image-broken', brokenImage), 'broken image');
    assert.equal(result.pass, false);
    assert.ok(result.score <= 40, `robots.txt blocking Google must cap the score, got ${result.score}`);
    // Untouched pages must not be flagged (no false positives on the rest of the site).
    const touched = new Set([...Object.values(BREAK), brokenImage, '(site)']);
    const falsePositives = result.unapproved.filter((d) => d.severity === 'block' && !touched.has(d.path) && d.kind !== 'link-missing');
    assert.deepEqual(falsePositives.map((d) => `${d.kind} ${d.path}`), []);
  } finally {
    server.close();
  }
});
