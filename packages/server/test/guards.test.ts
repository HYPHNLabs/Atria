// Unit tests: SSRF guard, rate limiting, the single-worker queue, retention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get, setFetch } from '@atria/engine';
import { assertPublicUrl, BlockedTargetError, checkUrlShape, guardedLookup, isBlockedIp } from '../src/ssrf.ts';
import { AuditLimitError, createJobFetch } from '../src/fetch.ts';
import { RateLimiter, takeAll } from '../src/ratelimit.ts';
import { QueueFullError, SerialQueue } from '../src/queue.ts';
import { AuditStore } from '../src/store.ts';

// ---------- SSRF ----------

test('private, loopback, link-local, metadata and reserved addresses are blocked', () => {
  for (const ip of [
    '127.0.0.1', '127.255.255.254', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '169.254.0.1',
    '100.64.0.1', '100.100.100.200', '0.0.0.0', '224.0.0.1', '255.255.255.255', '192.0.2.10', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd00:ec2::254', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', 'ff02::1', '[::1]', 'fe80::1%eth0', 'not-an-ip',
  ])
    assert.equal(isBlockedIp(ip), true, ip);
  for (const ip of ['1.1.1.1', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2a00:1450:4009:81a::200e']) assert.equal(isBlockedIp(ip), false, ip);
});

test('URL shape: only public http(s) on standard ports, no credentials, no internal names', () => {
  for (const bad of [
    'ftp://example.com/', 'file:///etc/passwd', 'gopher://example.com/', 'http://user:pass@example.com/', 'http://example.com:8080/', 'https://example.com:22/',
    'http://localhost/', 'http://foo.localhost/', 'http://intranet/', 'http://printer.local/', 'http://db.internal/', 'http://metadata.google.internal/',
    'http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://017700000001/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://169.254.169.254/latest/meta-data/', 'not a url',
  ])
    assert.throws(() => checkUrlShape(bad), BlockedTargetError, bad);
  assert.equal(checkUrlShape('https://example.com/blog').hostname, 'example.com');
  assert.equal(checkUrlShape('http://93.184.215.14/').hostname, '93.184.215.14');
  // The local-test escape hatch skips address checks, never the scheme check.
  assert.equal(checkUrlShape('http://127.0.0.1:4000/', { allowPrivate: true }).port, '4000');
  assert.throws(() => checkUrlShape('file:///etc/passwd', { allowPrivate: true }), BlockedTargetError);
});

test('DNS check: a name with any private address is refused (rebinding-style answers too)', async () => {
  const resolver = (map: Record<string, string[]>) => async (host: string) => (map[host] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  const resolve = resolver({ 'public.example.org': ['93.184.215.14'], 'sneaky.example.org': ['93.184.215.14', '10.0.0.5'], 'meta.example.org': ['169.254.169.254'], 'v6.example.org': ['::1'], 'empty.example.org': [] });
  await assertPublicUrl('https://public.example.org/', { resolve });
  for (const host of ['sneaky', 'meta', 'v6', 'empty']) await assert.rejects(assertPublicUrl(`https://${host}.example.org/`, { resolve }), BlockedTargetError, host);
  await assert.rejects(assertPublicUrl('https://nx.example.org/', { resolve: async () => Promise.reject(new Error('ENOTFOUND')) }), BlockedTargetError);
});

test('connect-time lookup refuses names that resolve to loopback', async () => {
  const lookup = guardedLookup();
  const err = await new Promise<NodeJS.ErrnoException | null>((done) => lookup('localhost', {}, (e) => done(e)));
  assert.equal(err?.code, 'EBLOCKEDTARGET');
  const ok = await new Promise<unknown>((done) => guardedLookup({ allowPrivate: true })('localhost', {}, (e, addr) => done(e ?? addr)));
  assert.equal(typeof ok, 'string');
});

const signal = () => new AbortController().signal;

test('the job fetch refuses private targets before any request is sent', async () => {
  const f = createJobFetch({ maxRequests: 10, maxResponseBytes: 1024, requestTimeoutMs: 2000, signal: signal() });
  await assert.rejects(f('http://169.254.169.254/latest/meta-data/', {}), BlockedTargetError);
  await assert.rejects(f('http://127.0.0.1/', {}), BlockedTargetError);
  await assert.rejects(f('http://localhost/', {}), BlockedTargetError);
});

test('a redirect hop to a private address is refused (every hop is checked)', async () => {
  const guarded = createJobFetch({ maxRequests: 10, maxResponseBytes: 1024, requestTimeoutMs: 2000, signal: signal() });
  const seen: string[] = [];
  // First hop: a public site answering 302 to the metadata service. Faked so the test needs no network.
  setFetch(async (url, init) => {
    seen.push(url);
    if (url === 'https://redirector.example.org/') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } });
    return guarded(url, init);
  });
  try {
    const r = await get('https://redirector.example.org/', { retries: 0 });
    assert.equal(r.status, 0);
    assert.match(r.body, /BlockedTargetError|private or reserved/);
    assert.deepEqual(seen, ['https://redirector.example.org/', 'http://169.254.169.254/latest/meta-data/']);
  } finally {
    setFetch(null);
  }
});

test('response size cap, non-text bodies discarded, request budget and cancellation', async () => {
  const big = 'x'.repeat(4096);
  const server = createServer((req, res) => {
    if (req.url === '/big') return res.writeHead(200, { 'content-type': 'text/html' }).end(big);
    if (req.url === '/chunked') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write(big);
      return res.end(big);
    }
    if (req.url === '/image') return res.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.alloc(4096));
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const f = createJobFetch({ allowPrivate: true, maxRequests: 5, maxResponseBytes: 1024, requestTimeoutMs: 2000, signal: signal() });
    assert.equal(await (await f(`${base}/small`, {})).text(), 'ok');
    await assert.rejects(f(`${base}/big`, {}), AuditLimitError);
    await assert.rejects(f(`${base}/chunked`, {}), AuditLimitError);
    const img = await f(`${base}/image`, {});
    assert.equal(img.status, 200);
    assert.equal((await img.arrayBuffer()).byteLength, 0);
    await f(`${base}/small`, {});
    await assert.rejects(f(`${base}/small`, {}), /budget/);
    assert.equal(f.requests(), 6);

    const ctl = new AbortController();
    const g = createJobFetch({ allowPrivate: true, maxRequests: 5, maxResponseBytes: 1024, requestTimeoutMs: 2000, signal: ctl.signal });
    ctl.abort();
    await assert.rejects(g(`${base}/small`, {}), /cancelled/);
  } finally {
    server.close();
  }
});

// ---------- rate limits ----------

test('rate limiter: per-key limit, retry-after, window reset, sweep', () => {
  let now = 0;
  const rl = new RateLimiter(2, 60_000, () => now);
  assert.equal(rl.take('a').ok, true);
  assert.equal(rl.take('a').ok, true);
  const refused = rl.take('a');
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.retryAfterSec, 60);
  assert.equal(rl.take('b').ok, true, 'other keys are independent');
  now = 30_000;
  const later = rl.take('a');
  assert.equal(!later.ok && later.retryAfterSec, 30);
  now = 60_000;
  assert.equal(rl.take('a').ok, true, 'a new window starts');
  now = 200_000;
  rl.sweep();
  assert.equal(rl.size, 0);
});

test('rate limiter: takeAll refunds earlier limiters when a later one refuses', () => {
  const perIp = new RateLimiter(5, 60_000);
  const global = new RateLimiter(1, 60_000);
  assert.equal(takeAll([[perIp, 'ip1'], [global, 'g']]).ok, true);
  assert.equal(takeAll([[perIp, 'ip2'], [global, 'g']]).ok, false);
  // ip2's use was given back, so it still has all 5.
  for (let i = 0; i < 5; i++) assert.equal(perIp.take('ip2').ok, true);
  assert.equal(perIp.take('ip2').ok, false);
});

// ---------- queue ----------

test('queue runs one job at a time, in order, and survives a failing job', async () => {
  let active = 0;
  let peak = 0;
  const order: string[] = [];
  const errors: string[] = [];
  const q = new SerialQueue(
    async (id) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      order.push(id);
      active--;
      if (id === 'b') throw new Error('boom');
    },
    10,
    (id) => errors.push(id),
  );
  assert.equal(q.enqueue('a'), 0);
  assert.equal(q.enqueue('b'), 1);
  assert.equal(q.enqueue('c'), 2);
  assert.equal(q.enqueue('b'), 1, 'enqueueing a queued id returns its place');
  assert.equal(q.position('c'), 2);
  assert.equal(q.position('zzz'), null);
  await q.drained();
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.equal(peak, 1);
  assert.deepEqual(errors, ['b']);
  assert.equal(q.running, null);
  q.enqueue('d');
  await q.drained();
  assert.deepEqual(order, ['a', 'b', 'c', 'd'], 'the queue restarts after going idle');
});

test('queue refuses new jobs when full', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const q = new SerialQueue(() => gate, 2);
  q.enqueue('running');
  q.enqueue('w1');
  q.enqueue('w2');
  assert.throws(() => q.enqueue('w3'), QueueFullError);
  release();
  await q.drained();
});

// ---------- retention ----------

test('store deletes reports older than the retention period and marks interrupted jobs failed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'atria-store-'));
  try {
    let now = Date.parse('2026-01-01T00:00:00Z');
    const day = 86_400_000;
    const store = new AuditStore(dir, 30 * day, () => now);
    await store.init();
    const old = await store.create('https://old.example.org', 'web');
    await store.update(old.id, { status: 'done', finishedAt: new Date(now).toISOString() });
    await store.saveReport(old.id, '<p>old</p>');
    now += 20 * day;
    const fresh = await store.create('https://fresh.example.org', 'mcp');
    await store.update(fresh.id, { status: 'done', finishedAt: new Date(now).toISOString() });
    const stuck = await store.create('https://stuck.example.org', 'web');
    await store.update(stuck.id, { status: 'running' });
    now += 11 * day;
    assert.equal(await store.sweep(), 1);
    assert.equal(store.get(old.id), null);
    assert.equal(await store.readReport(old.id), null);
    assert.ok(store.get(fresh.id));
    assert.deepEqual((await readdir(join(dir, 'audits'))).sort(), [fresh.id, stuck.id].sort());

    // Reuse: only a recent, non-failed audit of the same site.
    assert.equal(store.findReusable('https://fresh.example.org', 24 * 3_600_000), null, 'finished 11 days ago');
    assert.equal(store.findReusable('https://fresh.example.org', 30 * day)?.id, fresh.id);

    // A restart marks the job that was running as failed.
    const again = new AuditStore(dir, 30 * day, () => now);
    await again.init();
    assert.equal(again.get(stuck.id)?.status, 'failed');
    assert.equal(again.get(stuck.id)?.error?.code, 'interrupted');
    assert.equal(again.get('../../etc/passwd'), null, 'ids are validated');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- audit timeout ----------

test('an audit that runs past the timeout is stopped and the queue moves on', { timeout: 20_000 }, async () => {
  const { AuditService } = await import('../src/service.ts');
  const { loadConfig } = await import('../src/config.ts');
  const { silentLog } = await import('../src/log.ts');
  const dir = await mkdtemp(join(tmpdir(), 'atria-timeout-'));
  let calls = 0;
  const svc = new AuditService(loadConfig({ DATA_DIR: dir, AUDIT_TIMEOUT_MS: '1000', ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS: '1' }), silentLog, {
    audit: () => {
      calls++;
      return new Promise((_, reject) => setTimeout(() => reject(new Error('slow site')), 1500));
    },
  });
  try {
    await svc.init();
    const a = await svc.request('http://127.0.0.1:9/', 'mcp', 'ip');
    const b = await svc.request('http://127.0.0.2:9/', 'mcp', 'ip');
    await svc.queue.drained();
    assert.equal(svc.store.get(a.record.id)?.status, 'failed');
    assert.equal(svc.store.get(a.record.id)?.error?.code, 'timeout');
    assert.equal(svc.store.get(b.record.id)?.error?.code, 'timeout');
    assert.equal(calls, 2);
  } finally {
    svc.close();
    await rm(dir, { recursive: true, force: true });
  }
});
