// End to end through the CLI, the way the skills call it, against a local
// fixture WordPress site (no network, no real site). Covers every step's CLI
// path except `look` (needs a browser; run it by hand, see test/fixtures).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFixtureSite, type FixtureSite } from './fixtures/wp-site.ts';
import { hostSlug } from '../src/urls.ts';

const CLI = resolve(import.meta.dirname, '../src/cli.ts');
let site: FixtureSite;
let home: string;
let ws: string;

function atria(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) =>
    execFile(process.execPath, [CLI, ...args], { env: { ...process.env, ATRIA_HOME: home }, timeout: 120_000 }, (err, out, errOut) =>
      done({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out, err: errOut }),
    ),
  );
}
const read = (f: string) => readFile(join(ws, f), 'utf8');
const json = async <T = Record<string, unknown>>(f: string) => JSON.parse(await read(f)) as T;

before(async () => {
  site = await startFixtureSite();
  home = await mkdtemp(join(tmpdir(), 'atria-e2e-'));
  ws = join(home, hostSlug(site.origin));
});
after(() => site.close());

test('every step runs end to end on a fixture site; parked items show in every later report', { timeout: 300_000 }, async () => {
  // 1. audit
  let r = await atria('audit', site.origin);
  assert.equal(r.code, 0, r.err);
  const audit = await json<{ milestone: string; extractPlaybook: string; readiness: { id: string }[]; features: { id: string }[]; findings: { message: string }[]; inventory: { path: string }[] }>('reports/audit.json');
  assert.equal(audit.milestone, 'M1');
  assert.equal(audit.extractPlaybook, 'classic theme');
  assert.ok(audit.features.some((f) => f.id === 'cf7'));
  assert.ok(audit.readiness.some((x) => x.id === 'form-destination'));
  assert.ok(!audit.inventory.some((i) => i.path === '/private/'), 'robots-disallowed URL left out');
  assert.ok(audit.findings.some((f) => /disallowed by robots\.txt/.test(f.message)));
  for (const f of ['audit.md', 'audit.html']) assert.ok(existsSync(join(ws, 'reports', f)));

  // 2. readiness: answers recorded in the manifest, parked items listed
  await writeFile(
    join(ws, 'readiness.json'),
    JSON.stringify({
      site: site.origin,
      updatedAt: new Date().toISOString(),
      items: {
        github: { status: 'provided', answer: 'gh signed in; new private repo during deploy' },
        cloudflare: { status: 'parked', note: 'account next week' },
        dns: { status: 'parked' },
        'form-destination': { status: 'provided', answer: 'hello@fernfield.example' },
        'email-service': { status: 'decided', answer: 'Cloudflare Email Routing' },
        turnstile: { status: 'parked' },
        'consent-decision': { status: 'decided', answer: 'Keep a consent banner' },
      },
    }),
  );
  r = await atria('readiness', site.origin);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /3 parked/);
  const manifest = await json<{ parked: { id: string }[]; readiness: { walked: boolean; items: { id: string; status: string; answer: string | null }[] } }>('manifest.json');
  assert.deepEqual(manifest.parked.map((p) => p.id), ['cloudflare', 'dns', 'turnstile']);
  assert.equal(manifest.readiness.items.find((i) => i.id === 'form-destination')!.answer, 'hello@fernfield.example');
  assert.match(await read('reports/readiness.md'), /## Still blocking[\s\S]*Cloudflare account\*\* blocks \/atria:deploy/);

  // 3. extract: sample, then everything
  r = await atria('extract', site.origin, '--limit', '3');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Extracted 3 of 6 entries/);
  r = await atria('extract', site.origin);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Extracted 6 entries \(rest\), 1 media, 1 forms/);
  assert.ok(existsSync(join(ws, 'content', 'page', 'contact.md')));

  // 4. seo: freeze, then a fix decision becomes an allowlist rule
  r = await atria('seo', site.origin);
  assert.equal(r.code, 0, r.err);
  const seo = await json<{ issues: { id: string }[]; sitemaps: unknown[] }>('seo.json');
  assert.equal(seo.sitemaps.length, 2);
  await writeFile(join(ws, 'seo-decisions.json'), JSON.stringify({ decidedAt: new Date().toISOString(), issues: Object.fromEntries(seo.issues.map((i) => [i.id, { choice: 'fix', reason: 'Owner wants this improved' }])) }));
  r = await atria('seo-decide', site.origin);
  assert.equal(r.code, 0, r.err);

  // 5. features: readiness answers flow in (destination, delivery, consent; Turnstile parked → off)
  r = await atria('features', site.origin);
  assert.equal(r.code, 0, r.err);
  const features = await json<{ forms: { handling: string; destination: string }[]; delivery: { service: string; turnstile: boolean }; analytics: { consent: string }; open: string[] }>('features.json');
  assert.deepEqual(features.forms.map((f) => [f.handling, f.destination]), [['worker', 'hello@fernfield.example']]);
  assert.equal(features.delivery.service, 'email-routing');
  assert.equal(features.delivery.turnstile, false);
  assert.equal(features.analytics.consent, 'banner');
  assert.deepEqual(features.open, []);

  // 6. build (the Astro project; installing and building it needs the network)
  r = await atria('build', site.origin);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Built 6 routes/);
  assert.ok(existsSync(join(ws, 'site', 'wrangler.jsonc')));
  assert.ok(existsSync(join(ws, 'site', 'public', 'wp-content', 'uploads', '2024', '03', 'garden.png')));

  // 7. deploy preflight: creates nothing; the parked Cloudflare account blocks it
  r = await atria('deploy', site.origin, '--offline');
  assert.match(r.err, /\[parked\] Cloudflare account is needed before \/atria:deploy/);
  assert.match(await read('reports/deploy.md'), /⛔ \*\*This step cannot finish until you provide:\*\* Cloudflare account/);

  // 8. verify: the old site against itself scores 100 (the comparison machinery end to end)
  r = await atria('verify', site.origin, '--candidate', site.origin, '--no-screenshots');
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /Migration confidence: 100\/100/);

  // 9. launch guide
  r = await atria('launch', site.origin);
  assert.equal(r.code, 0, r.err);
  assert.match(await read('reports/launch.md'), /cannot finish until you provide:\*\* Domain \/ DNS access/);

  // Parked items appear in every later report.
  for (const f of ['extract', 'seo', 'features', 'deploy', 'verify', 'launch']) assert.match(await read(`reports/${f}.md`), /## Parked for later[\s\S]*Cloudflare account/, f);

  // robots.txt was honoured throughout: the disallowed page was never requested.
  assert.ok(!site.requests.some((p) => p.startsWith('/private/')), 'a robots-disallowed path was requested');
});

test('a site whose robots.txt blocks crawlers is not read unless the owner overrides', { timeout: 120_000 }, async () => {
  const blocked = await startFixtureSite(0, { robots: 'User-agent: *\nDisallow: /\n' });
  try {
    let r = await atria('audit', blocked.origin);
    assert.notEqual(r.code, 0);
    assert.match(r.err, /robots\.txt .* asks crawlers not to read \/.*--ignore-robots/);
    assert.deepEqual(blocked.requests, ['/robots.txt']);
    r = await atria('audit', blocked.origin, '--ignore-robots');
    assert.equal(r.code, 0, r.err);
    // The override is remembered for the next steps.
    r = await atria('extract', blocked.origin, '--limit', '1');
    assert.equal(r.code, 0, r.err);
  } finally {
    await blocked.close();
  }
});
