// Integration: the real server on a local port, a real MCP client over
// Streamable HTTP, and the engine's fixture WordPress site. No network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startFixtureSite, type FixtureSite } from '../../engine/test/fixtures/wp-site.ts';
import { startService, type Running } from './helpers.ts';

let site: FixtureSite;
let blockedSite: FixtureSite;
let svc: Running;
let client: Client;

type View = { id: string; status: string; reportUrl: string | null; reused?: boolean; summary: Record<string, any> | null; error: { code: string } | null };

before(async () => {
  site = await startFixtureSite();
  blockedSite = await startFixtureSite(0, { robots: 'User-agent: *\nDisallow: /\n' });
  // Loopback is allowed here only so the local fixture can be audited.
  svc = await startService({ ATRIA_UNSAFE_ALLOW_PRIVATE_TARGETS: '1', TURNSTILE_DISABLED: '1' });
  client = new Client({ name: 'atria-test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${svc.base}/mcp`)));
});
after(async () => {
  await client?.close();
  await svc?.close();
  await site?.close();
  await blockedSite?.close();
});

test('lists three read-only tools with explicit annotations and titles', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['audit_site', 'get_audit', 'readiness_checklist']);
  for (const t of tools) {
    assert.ok(t.title && t.description && t.outputSchema, t.name);
    assert.equal(t.annotations?.readOnlyHint, true, t.name);
    assert.equal(t.annotations?.destructiveHint, false, t.name);
    assert.equal(typeof t.annotations?.openWorldHint, 'boolean', t.name);
    assert.ok(t.annotations?.title, t.name);
  }
  assert.equal(tools.find((t) => t.name === 'audit_site')!.annotations!.openWorldHint, true);
});

test('audit_site audits the fixture site and returns a summary and a report link', { timeout: 120_000 }, async () => {
  const r = await client.callTool({ name: 'audit_site', arguments: { url: site.origin } });
  assert.notEqual(r.isError, true, JSON.stringify(r.content));
  const v = r.structuredContent as View;
  assert.equal(v.status, 'done', JSON.stringify(v.error));
  assert.equal(v.reused, false);
  assert.equal(v.summary!.wordpress.detected, true);
  assert.equal(v.summary!.wordpress.version, '6.6.2');
  assert.ok(v.summary!.pagesSampled >= 1 && v.summary!.pagesSampled <= 15);
  assert.ok(v.summary!.features.some((f: { name: string }) => /Contact Form 7/.test(f.name)));
  assert.ok(!('estimate' in v.summary!), 'no effort or price estimate in the summary');
  assert.match(v.reportUrl!, new RegExp(`^${svc.base}/r/[A-Za-z0-9_-]{22}$`));
  const text = (r.content as { type: string; text: string }[])[0].text;
  assert.match(text, /Full report: http/);

  // robots.txt was respected: the disallowed page was never requested.
  assert.ok(!site.requests.some((p) => p.startsWith('/private/')), 'did not read /private/');

  const page = await fetch(v.reportUrl!);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(page.headers.get('content-security-policy')!, /default-src 'none'/);
  const html = await page.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(html, /hands-on time/, 'effort tile is replaced (showEstimate: false)');

  const g = await client.callTool({ name: 'get_audit', arguments: { id: v.id } });
  assert.equal((g.structuredContent as View).status, 'done');

  const c = await client.callTool({ name: 'readiness_checklist', arguments: { id: v.id } });
  assert.notEqual(c.isError, true);
  const cl = c.structuredContent as { items: { id: string; status: string }[]; plan: unknown[] };
  assert.ok(cl.items.some((i) => i.id === 'github'));
  assert.ok(cl.plan.length > 0);

  const again = await client.callTool({ name: 'audit_site', arguments: { url: site.origin + '/' } });
  assert.equal((again.structuredContent as View).id, v.id, 'a recent audit of the same site is reused');
  assert.equal((again.structuredContent as View).reused, true);
});

test('a site whose robots.txt disallows crawling is not audited', { timeout: 60_000 }, async () => {
  const r = await client.callTool({ name: 'audit_site', arguments: { url: blockedSite.origin } });
  const v = r.structuredContent as View;
  assert.equal(v.status, 'failed');
  assert.equal(v.error!.code, 'robots_disallowed');
  assert.deepEqual(blockedSite.requests, ['/robots.txt']);
});

test('unknown ids and unfinished checklists return tool errors', async () => {
  const g = await client.callTool({ name: 'get_audit', arguments: { id: 'AAAAAAAAAAAAAAAAAAAAAA' } });
  assert.equal(g.isError, true);
  const c = await client.callTool({ name: 'readiness_checklist', arguments: { id: '../../etc/passwd' } });
  assert.equal(c.isError, true);
});

test('with the default guard, private and metadata addresses are refused', async () => {
  const strict = await startService({ TURNSTILE_DISABLED: '1' });
  const c = new Client({ name: 'atria-test', version: '0.0.0' });
  try {
    await c.connect(new StreamableHTTPClientTransport(new URL(`${strict.base}/mcp`)));
    for (const url of [site.origin, 'http://169.254.169.254/latest/meta-data/', 'http://localhost/', 'http://[::1]/', 'file:///etc/passwd']) {
      const r = await c.callTool({ name: 'audit_site', arguments: { url } });
      assert.equal(r.isError, true, url);
      assert.match((r.content as { text: string }[])[0].text, /private|reserved|public website|http and https|standard ports|valid/, url);
    }
    assert.equal(strict.service.store.size, 0, 'nothing was queued');
  } finally {
    await c.close();
    await strict.close();
  }
});
