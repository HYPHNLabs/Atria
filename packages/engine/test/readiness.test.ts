import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { robotsAllows, robotsRules } from '../src/robots.ts';
import { allowedByRobots, get, guardRobots, ROBOTS_BLOCKED } from '../src/http.ts';
import { blockingFor, looksSecret, parkedMarkdown, readinessMarkdown, syncReadiness } from '../src/readiness/index.ts';
import { workspaceFor } from '../src/workspace.ts';
import { templateDir } from '../src/build/index.ts';
import type { Manifest } from '../src/manifest.ts';

test('robots: AtriaBot group wins over *, longest match, Allow on a tie, wildcards', () => {
  const txt = 'User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\nDisallow: /*.pdf$\n\nUser-agent: Googlebot\nDisallow: /\n';
  const star = robotsRules(txt);
  assert.equal(star.group, '*');
  assert.equal(robotsAllows(star, '/about/'), true);
  assert.equal(robotsAllows(star, '/wp-admin/options.php'), false);
  assert.equal(robotsAllows(star, '/wp-admin/admin-ajax.php'), true);
  assert.equal(robotsAllows(star, '/files/menu.pdf'), false);
  assert.equal(robotsAllows(star, '/files/menu.pdf?x=1'), true);
  assert.equal(robotsAllows(star, '/robots.txt'), true);

  const named = robotsRules('User-agent: *\nDisallow:\n\nUser-agent: AtriaBot\nDisallow: /\n');
  assert.equal(named.group, 'AtriaBot');
  assert.equal(robotsAllows(named, '/'), false);
  // Another bot's block does not apply to AtriaBot.
  assert.equal(robotsAllows(robotsRules('User-agent: BadBot\nDisallow: /\n'), '/'), true);
  // Several user-agent lines share one group.
  assert.equal(robotsAllows(robotsRules('User-agent: Foo\nUser-agent: atriabot\nDisallow: /x/\n'), '/x/y'), false);
});

test('robots: the guard stops requests to disallowed paths on the guarded site only', async () => {
  guardRobots('https://old.example', robotsRules('User-agent: *\nDisallow: /private/\n'));
  try {
    assert.equal(allowedByRobots('https://old.example/private/notes/'), false);
    assert.equal(allowedByRobots('https://old.example/about/'), true);
    assert.equal(allowedByRobots('https://new.example/private/'), true);
    const r = await get('https://old.example/private/');
    assert.equal(r.status, 0);
    assert.equal(r.body, ROBOTS_BLOCKED);
  } finally {
    guardRobots(null);
  }
});

test('readiness: answers that look like secrets are caught; normal answers are not', () => {
  for (const s of ['ghp_' + 'a'.repeat(36), 'github_pat_' + 'B'.repeat(30), 're_' + 'x'.repeat(24), 'abcd efgh ijkl mnop qrst uvwx', 'password: hunter22', 'token=0123456789abcdef', 'A'.repeat(48)])
    assert.equal(looksSecret(s), true, s);
  for (const s of ['hello@fernfield.example', 'Cloudflare Email Routing', 'owner/fernfield-site', '/Users/sam/Downloads/fernfield.WordPress.2026-11-30.xml', 'Keep a consent banner', '0x4AAAAAAABkMYinukE8nzY', undefined])
    assert.equal(looksSecret(s), false, String(s));
});

function fakeManifest(restApi = true): Manifest {
  const now = new Date().toISOString();
  const r = (id: string, label: string, status: string) => ({ id, label, status, why: '', ask: '' });
  return {
    version: 1,
    origin: 'https://fern.example',
    createdAt: now,
    updatedAt: now,
    parked: [],
    audit: {
      tech: { restApi },
      readiness: [r('github', 'GitHub repository', 'needed'), r('cloudflare', 'Cloudflare account', 'needed'), r('dns', 'Domain / DNS access', 'needed'), r('wp-access', 'WordPress access', restApi ? 'optional' : 'needed'), r('turnstile', 'Spam protection (Turnstile)', 'needed'), r('analytics-ids', 'Analytics', 'ready')],
    },
  } as unknown as Manifest;
}

test('readiness: answers sync into the manifest; parked items carry their fallback and blockers', async () => {
  const home = await mkdtemp(join(tmpdir(), 'atria-ready-'));
  const ws = workspaceFor('https://fern.example', home);
  const m = fakeManifest(false);

  // Before the checklist is walked, every later report says so, and deploy is blocked.
  assert.equal((await syncReadiness(ws, m))!.walked, false);
  assert.match(parkedMarkdown(m, 'extract'), /has not been walked yet/);
  assert.deepEqual(blockingFor(m, 'deploy'), ['GitHub repository', 'Cloudflare account']);

  await mkdir(ws.root, { recursive: true });
  await writeFile(
    join(ws.root, 'readiness.json'),
    JSON.stringify({
      items: {
        github: { status: 'provided', answer: 'gh auth login done; new private repo at deploy' },
        cloudflare: { status: 'parked', note: 'account next week' },
        'wp-access': { status: 'parked' },
        turnstile: { status: 'provided', answer: 'secret: ' + 'z'.repeat(40) },
        dns: { status: 'decided', answer: 'Move nameservers to Cloudflare' },
        'made-up': { status: 'parked' },
      },
    }),
  );
  const sync = (await syncReadiness(ws, m))!;
  assert.equal(sync.walked, true);
  assert.deepEqual(sync.secrets, ['turnstile']);
  assert.deepEqual(sync.unknown, ['made-up']);
  assert.equal(m.readiness!.items.find((x) => x.id === 'turnstile')!.answer, '[removed: looked like a password, key or token]');
  assert.deepEqual(m.parked.map((p) => p.id), ['cloudflare', 'wp-access', 'made-up']);
  assert.deepEqual(m.parked[0].neededBy, ['deploy']);

  // Every later step shows the parked items; the step they block is flagged.
  for (const step of ['extract', 'seo', 'look', 'features', 'deploy', 'verify', 'launch'] as const) assert.match(parkedMarkdown(m, step), /## Parked for later[\s\S]*Cloudflare account/, step);
  assert.match(parkedMarkdown(m, 'deploy'), /⛔ \| \*\*Cloudflare account/);
  assert.match(parkedMarkdown(m, 'deploy'), /cannot finish until you provide:\*\* Cloudflare account/);
  assert.doesNotMatch(parkedMarkdown(m, 'seo'), /cannot finish/);
  // With REST closed, a parked export blocks extraction; with REST open it only weakens it.
  assert.deepEqual(blockingFor(m, 'extract'), ['WordPress access']);
  assert.deepEqual(blockingFor(fakeManifest(true), 'extract'), []);
  assert.deepEqual(blockingFor(m, 'launch'), []);

  const md = readinessMarkdown(m, sync);
  assert.match(md, /## Provided or decided[\s\S]*GitHub repository/);
  assert.match(md, /## Still blocking[\s\S]*Cloudflare account\*\* blocks \/atria:deploy/);
  assert.doesNotMatch(md, /z{40}/);
});

test('readiness: a malformed readiness.json is reported, not fatal', async () => {
  const home = await mkdtemp(join(tmpdir(), 'atria-ready-'));
  const ws = workspaceFor('https://fern.example', home);
  await mkdir(ws.root, { recursive: true });
  await writeFile(join(ws.root, 'readiness.json'), JSON.stringify({ items: { github: { status: 'maybe' } } }));
  const sync = (await syncReadiness(ws, fakeManifest()))!;
  assert.equal(sync.walked, false);
  assert.match(sync.warnings[0], /does not match the expected shape/);
});

test('build: the site template is found in a source checkout', () => {
  assert.match(templateDir(), /packages\/template$/);
});
