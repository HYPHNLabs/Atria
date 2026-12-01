// Integration: the website API (POST /api/audit, GET /api/audit/:id, GET /r/:id)
// against the fixture site. Turnstile uses Cloudflare's official test keys
// against the real siteverify endpoint; those tests skip when offline.
// https://developers.cloudflare.com/turnstile/troubleshooting/testing/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFixtureSite, type FixtureSite } from '../../engine/test/fixtures/wp-site.ts';
import { verifyTurnstile } from '../src/turnstile.ts';
import { startService, type Running } from './helpers.ts';

const PASS_SECRET = '1x0000000000000000000000000000000AA';
const FAIL_SECRET = '2x0000000000000000000000000000000AA';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
const SITE_ORIGIN = 'https://atria.hyphnlabs.com';
const LOCAL = { ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS: '1' };

let site: FixtureSite;
let online = false;

before(async () => {
  site = await startFixtureSite();
  const probe = await verifyTurnstile(DUMMY_TOKEN, { secret: PASS_SECRET, verifyUrl: 'https://challenges.cloudflare.com/turnstile/v0/siteverify', timeoutMs: 8000 });
  online = probe.ok;
});
after(() => site?.close());

const post = (svc: Running, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${svc.base}/api/audit`, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE_ORIGIN, ...headers }, body: JSON.stringify(body) });

async function poll(svc: Running, id: string) {
  for (let i = 0; i < 240; i++) {
    const r = await fetch(`${svc.base}/api/audit/${id}`);
    const data = (await r.json()) as { status: string; reportUrl: string | null; summary: Record<string, any> | null; error: unknown };
    if (data.status === 'done' || data.status === 'failed') return data;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('audit did not finish');
}

test('form flow with a passing Turnstile test key: queue, poll, report', { timeout: 120_000 }, async (t) => {
  if (!online) return t.skip('Turnstile siteverify not reachable');
  const svc = await startService({ ...LOCAL, TURNSTILE_SECRET_KEY: PASS_SECRET });
  try {
    const r = await post(svc, { url: site.origin, turnstileToken: DUMMY_TOKEN });
    assert.equal(r.status, 202);
    assert.equal(r.headers.get('access-control-allow-origin'), SITE_ORIGIN);
    const created = (await r.json()) as { id: string; status: string; position: number | null; reused: boolean; statusUrl: string };
    assert.match(created.id, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(created.reused, false);
    assert.equal(created.statusUrl, `${svc.base}/api/audit/${created.id}`);
    const done = await poll(svc, created.id);
    assert.equal(done.status, 'done', JSON.stringify(done.error));
    assert.equal(done.summary!.wordpress.detected, true);
    assert.equal(done.reportUrl, `${svc.base}/r/${created.id}`);
    const page = await fetch(done.reportUrl!);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /noindex/);
  } finally {
    await svc.close();
  }
});

test('a failing Turnstile token is refused before anything is queued', { timeout: 30_000 }, async (t) => {
  if (!online) return t.skip('Turnstile siteverify not reachable');
  const svc = await startService({ ...LOCAL, TURNSTILE_SECRET_KEY: FAIL_SECRET });
  try {
    const r = await post(svc, { url: site.origin, turnstileToken: DUMMY_TOKEN });
    assert.equal(r.status, 403);
    assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'turnstile_failed');
    const missing = await post(svc, { url: site.origin });
    assert.equal(missing.status, 403);
    assert.equal(svc.service.store.size, 0);
  } finally {
    await svc.close();
  }
});

test('without a Turnstile secret the form is closed', async () => {
  const svc = await startService(LOCAL);
  try {
    const r = await post(svc, { url: site.origin, turnstileToken: DUMMY_TOKEN });
    assert.equal(r.status, 503);
    assert.equal(((await r.json()) as { error: { code: string } }).error.code, 'turnstile_not_configured');
  } finally {
    await svc.close();
  }
});

test('validation, CORS, rate limits, health, domain challenge and unknown ids', { timeout: 60_000 }, async () => {
  const svc = await startService({ ...LOCAL, TURNSTILE_DISABLED: '1', LIMIT_WEB_PER_IP_PER_HOUR: '1', REUSE_HOURS: '0', OPENAI_APPS_CHALLENGE: 'fake-challenge-token' });
  try {
    // CORS: only the website's origin.
    const pre = await fetch(`${svc.base}/api/audit`, { method: 'OPTIONS', headers: { origin: SITE_ORIGIN, 'access-control-request-method': 'POST' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), SITE_ORIGIN);
    const other = await fetch(`${svc.base}/api/audit`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);

    assert.equal((await fetch(`${svc.base}/api/audit`, { method: 'POST', body: 'url=x' })).status, 415);
    assert.equal((await fetch(`${svc.base}/api/audit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' })).status, 400);
    assert.equal((await post(svc, { url: '' })).status, 400);
    assert.equal((await post(svc, { url: 'x'.repeat(20_000) })).status, 413);
    const bad = await post(svc, { url: 'ftp://example.com' });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as { error: { code: string } }).error.code, 'blocked_target');

    // One audit per IP per hour here; invalid requests above did not count.
    const first = await post(svc, { url: site.origin });
    assert.equal(first.status, 202);
    const second = await post(svc, { url: site.origin });
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) > 0);
    assert.equal(second.headers.get('access-control-allow-origin'), SITE_ORIGIN);
    await poll(svc, ((await first.json()) as { id: string }).id);

    const health = (await (await fetch(`${svc.base}/health`)).json()) as { ok: boolean; queue: { waiting: number } };
    assert.equal(health.ok, true);
    assert.equal(health.queue.waiting, 0);

    const challenge = await fetch(`${svc.base}/.well-known/openai-apps-challenge`);
    assert.equal(await challenge.text(), 'fake-challenge-token');
    assert.match(challenge.headers.get('content-type')!, /^text\/plain/);

    assert.equal((await fetch(`${svc.base}/api/audit/AAAAAAAAAAAAAAAAAAAAAA`)).status, 404);
    assert.equal((await fetch(`${svc.base}/api/audit/..%2F..%2Fetc`)).status, 404);
    const missing = await fetch(`${svc.base}/r/AAAAAAAAAAAAAAAAAAAAAA`);
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /expired/);
    assert.equal((await fetch(`${svc.base}/mcp`)).status, 405);
    assert.match(await (await fetch(`${svc.base}/robots.txt`)).text(), /Disallow: \//);
  } finally {
    await svc.close();
  }
});

test('production refuses unsafe settings', async () => {
  const { loadConfig } = await import('../src/config.ts');
  assert.throws(() => loadConfig({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'x', ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS: '1' }), /local tests/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'x', TURNSTILE_DISABLED: '1' }), /TURNSTILE_DISABLED/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /TURNSTILE_SECRET_KEY is required/);
  assert.equal(loadConfig({ NODE_ENV: 'production', TURNSTILE_SECRET_KEY: 'x' }).retentionDays, 30);
  assert.equal(loadConfig({ REPORT_RETENTION_DAYS: '7' }).retentionDays, 7);
});
