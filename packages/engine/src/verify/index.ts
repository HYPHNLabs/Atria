// Step 5: verify. Compares a candidate site (staging, preview or the new
// production) against the frozen baseline, URL by URL, and produces the
// migration score and report. Every difference is either approved by an
// allowlist rule with a reason or counts against the launch.
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { BaselinePage, BaselineSite } from '../baseline/index.ts';
import { captureScreenshots, shotFile, WIDTHS } from '../baseline/screens.ts';
import { get, pool } from '../http.ts';
import type { Manifest } from '../manifest.ts';
import { snapshotHtml } from '../seo.ts';
import { parseSitemapXml } from '../sitemap.ts';
import { pathOf } from '../urls.ts';
import { readJson, writeJson, type Workspace } from '../workspace.ts';
import { approvedBy, loadAllowlist, type Diff, type Rule } from './allowlist.ts';
import { comparePage, imagePathsOf, KIND_CATEGORY, type Category } from './compare.ts';
import { verifyHtml } from './report.ts';
import { compareImages, type VisualResult } from './visual.ts';

// staging: the candidate is an Atria staging deploy. Its noindex header and
// blocking robots.txt are expected (and required), not differences.
export type VerifyOptions = { candidate: string; allowlistFile?: string; tier: 'refresh' | 'lift'; screenshots: boolean; staging?: boolean; log: (s: string) => void };
export type Judged = Diff & { rule: string | null; reason: string | null };
export type PageRow = { path: string; type: string; oldStatus: number; newStatus: number; finalPath: string; categories: Partial<Record<Category, 'pass' | 'warn' | 'fail'>>; visual: number | null };
export type VerifyResult = {
  production: string;
  candidate: string;
  tier: 'refresh' | 'lift';
  staging: boolean;
  verifiedAt: string;
  score: number;
  pass: boolean;
  failures: number;
  categories: Record<Category, { weight: number; checks: number; passed: number; score: number }>;
  rows: PageRow[];
  unapproved: Judged[];
  approved: Judged[];
  unusedRules: string[];
  visual: VisualResult[];
  parked: Manifest['parked'];
  reportFile: string;
};

const WEIGHTS: Record<'refresh' | 'lift', Record<Category, number>> = {
  refresh: { urls: 30, seo: 22, schema: 10, links: 10, images: 8, content: 12, site: 8, visual: 0 },
  lift: { urls: 26, seo: 18, schema: 8, links: 8, images: 6, content: 10, site: 6, visual: 18 },
};

export async function runVerify(ws: Workspace, manifest: Manifest, opts: VerifyOptions): Promise<VerifyResult> {
  const { log, candidate, tier } = opts;
  const production = manifest.origin;
  const rules: Rule[] = await loadAllowlist(opts.allowlistFile);
  const pagesDir = join(ws.baselineDir, 'pages');
  const site = await readJson<BaselineSite>(join(ws.baselineDir, 'site.json')).catch(() => {
    throw new Error(`No baseline for ${production}. Run: atria baseline ${production}`);
  });
  const baseline = await Promise.all((await readdir(pagesDir)).filter((f) => f.endsWith('.json')).map((f) => readJson<BaselinePage>(join(pagesDir, f))));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = join(ws.reportsDir, `verify-${stamp}`);
  await mkdir(outDir, { recursive: true });
  log(`Verifying ${candidate} against the ${production} baseline (${baseline.length} URLs, tier ${tier})`);

  const brokenOnOld = new Set(baseline.filter((p) => p.status >= 400).map((p) => p.path.replace(/\/$/, '')));
  // ---- per-URL ----
  const diffs: Diff[] = [];
  const rows: PageRow[] = [];
  const imagePaths = new Set<string>();
  await pool(baseline, async (base) => {
    const r = await get(candidate + base.path, { accept: 'text/html' });
    const isHtml = (r.headers['content-type'] ?? '').includes('html');
    const cand = {
      status: r.status,
      finalPath: pathOf(r.url),
      chain: r.chain,
      // Staging's own noindex is set aside; the page's real directives are compared.
      xRobotsTag: opts.staging ? (r.headers['x-robots-tag'] ?? '').replace(/^noindex, nofollow$/i, '') || base.xRobotsTag : (r.headers['x-robots-tag'] ?? null),
      snapshot: r.status === 200 && isHtml ? snapshotHtml(r.body, r.url, [candidate, production]) : null,
    };
    const pageDiffs = comparePage(base, cand, production, tier, brokenOnOld);
    if (opts.staging && r.status < 500 && !/noindex/i.test(r.headers['x-robots-tag'] ?? ''))
      pageDiffs.push({ path: base.path, kind: 'staging-indexable', key: 'X-Robots-Tag', old: 'noindex', new: r.headers['x-robots-tag'] ?? null, severity: 'block' });
    diffs.push(...pageDiffs);
    if (base.status === 200 && cand.status === 200) for (const p of imagePathsOf(base.snapshot)) if (p.startsWith('/')) imagePaths.add(p);
    rows.push({ path: base.path, type: base.type, oldStatus: base.status, newStatus: cand.status, finalPath: cand.finalPath, categories: {}, visual: null });
  });
  log(`Compared ${rows.length} URLs`);

  // Images the old pages showed must load on the new site.
  await pool([...imagePaths], async (p) => {
    const r = await get(candidate + p, { accept: 'image/*' });
    if (r.status !== 200) diffs.push({ path: p, kind: 'image-broken', key: p, old: 200, new: r.status, severity: 'block' });
  });

  // ---- site-level ----
  const siteChecks: { kind: string; ok: boolean }[] = [];
  const siteDiff = (kind: string, key: string, o: unknown, n: unknown, severity: Diff['severity'] = 'block') => {
    diffs.push({ path: '(site)', kind, key, old: o, new: n, severity });
    siteChecks.push({ kind, ok: false });
  };
  const robots = await get(candidate + '/robots.txt', { accept: 'text/plain' });
  const disallowAll = (txt: string) => /user-agent:\s*\*[\s\S]*?disallow:\s*\/\s*$/im.test(txt);
  if (opts.staging) {
    // Staging must block crawlers; the live robots.txt is checked at launch.
    if (disallowAll(robots.body)) siteChecks.push({ kind: 'robots-txt', ok: true });
    else siteDiff('staging-indexable', 'robots.txt', 'Disallow: /', robots.status === 200 ? 'allows crawling' : robots.status);
  } else if (site.robotsTxt && robots.status !== 200) siteDiff('robots-txt', 'robots.txt', 'present', robots.status);
  else if (site.robotsTxt && disallowAll(robots.body) && !disallowAll(site.robotsTxt)) siteDiff('robots-txt', 'robots.txt', 'allows crawling', 'Disallow: / (blocks Google)');
  else siteChecks.push({ kind: 'robots-txt', ok: true });

  for (const [name, entries] of Object.entries(site.sitemaps)) {
    const r = await get(`${candidate}/${name}`, { accept: 'application/xml' });
    if (r.status !== 200) {
      siteDiff('sitemap-missing', name, 'present', r.status);
      continue;
    }
    const now = new Set(parseSitemapXml(r.body).entries.map((e) => pathOf(e.loc).replace(/\/$/, '')));
    const missing = entries.filter((e) => !now.has(e.loc.replace(/\/$/, '')));
    for (const m of missing) diffs.push({ path: `/${name}`, kind: 'sitemap-url-missing', key: m.loc, old: m.loc, new: null, severity: 'warn' });
    siteChecks.push({ kind: 'sitemap', ok: missing.length === 0 });
  }
  for (const [feed, status] of Object.entries(site.feeds)) {
    if (status !== 200) continue;
    const r = await get(candidate + feed, { accept: 'application/rss+xml' });
    if (r.status !== 200) siteDiff('feed-missing', feed, 200, r.status, feed.includes('comments') ? 'warn' : 'block');
    else siteChecks.push({ kind: 'feed', ok: true });
  }
  const probe = await get(`${candidate}/atria-verify-probe-${Date.now().toString(36)}/`, { accept: 'text/html' });
  if (probe.status === 200) siteDiff('soft-404', 'unknown URL', 404, `200 at ${pathOf(probe.url)}`);
  else siteChecks.push({ kind: 'soft-404', ok: true });

  log(`Checking ${site.uploads.length} legacy upload paths`);
  let uploadsMissing = 0;
  await pool(site.uploads, async (u) => {
    const r = await get(candidate + encodeURI(u), { accept: '*/*' });
    if (r.status !== 200) {
      uploadsMissing++;
      diffs.push({ path: u, kind: 'upload-missing', key: u, old: 200, new: r.status, severity: 'warn' });
    }
  });
  siteChecks.push({ kind: 'uploads', ok: uploadsMissing === 0 });

  // ---- visual ----
  const visual: VisualResult[] = [];
  if (opts.screenshots && site.screenshotPaths.length) {
    const shotsDir = join(outDir, 'screenshots');
    log(`Screenshots: ${site.screenshotPaths.length} URLs × ${WIDTHS.length} widths`);
    await captureScreenshots(candidate, site.screenshotPaths, shotsDir, log);
    for (const p of site.screenshotPaths) {
      for (const w of WIDTHS) {
        try {
          const diffFile = shotFile(shotsDir, p, w).replace(/\.png$/, '.diff.png');
          const { match, heightRatio } = await compareImages(shotFile(ws.screenshotsDir, p, w), shotFile(shotsDir, p, w), diffFile);
          visual.push({ path: p, width: w, match, heightRatio, diffFile: relative(outDir, diffFile) });
          const floor = tier === 'lift' ? 95 : 0;
          if (match < floor) diffs.push({ path: p, kind: 'visual-diff', key: `@${w}`, old: '100%', new: `${match}%`, severity: 'block' });
        } catch {
          // A missing screenshot on either side is already reported as a page diff.
        }
      }
    }
  }

  // ---- judge ----
  const judged: Judged[] = diffs.map((d) => {
    const r = approvedBy(d, rules);
    return { ...d, rule: r?.id ?? null, reason: r?.reason ?? null };
  });
  const unapproved = judged.filter((d) => !d.rule);
  const approved = judged.filter((d) => d.rule);
  const unusedRules = rules.filter((r) => !approved.some((a) => a.rule === r.id)).map((r) => r.id);

  // Category scores: each 200 page is one check per page category; a page
  // fails a category on any unapproved blocking diff, half-fails on a warning.
  const weights = WEIGHTS[tier];
  const live = rows.filter((r) => r.oldStatus === 200 || r.oldStatus >= 300);
  const categories = {} as VerifyResult['categories'];
  for (const cat of Object.keys(weights) as Category[]) {
    let checks = 0;
    let passed = 0;
    if (cat === 'site') {
      checks = siteChecks.length;
      passed = siteChecks.filter((c) => c.ok).length;
    } else if (cat === 'visual') {
      checks = visual.length;
      passed = visual.reduce((s, v) => s + v.match / 100, 0);
    } else if (cat === 'images') {
      const broken = unapproved.filter((d) => d.kind === 'image-broken').length;
      checks = live.length + imagePaths.size;
      passed = checks - broken - pagePenalty(unapproved, live, cat);
    } else {
      const pages = cat === 'urls' ? live : live.filter((r) => r.oldStatus === 200);
      checks = pages.length;
      passed = checks - pagePenalty(unapproved, pages, cat);
    }
    categories[cat] = { weight: weights[cat], checks, passed: Math.max(0, passed), score: checks ? Math.max(0, passed) / checks : 1 };
  }
  for (const row of rows) {
    for (const cat of ['urls', 'seo', 'schema', 'links', 'images', 'content'] as Category[]) {
      const own = unapproved.filter((d) => d.path === row.path && KIND_CATEGORY[d.kind] === cat);
      row.categories[cat] = own.some((d) => d.severity === 'block') ? 'fail' : own.length ? 'warn' : 'pass';
    }
    const v = visual.filter((x) => x.path === row.path);
    row.visual = v.length ? Math.round(v.reduce((s, x) => s + x.match, 0) / v.length) : null;
  }
  const totalWeight = Object.values(categories).reduce((s, c) => s + (c.checks ? c.weight : 0), 0);
  const blocking = unapproved.filter((d) => d.severity === 'block');
  // Averages dilute: four broken pages out of a hundred still average 96.
  // A site with anything blocking launch is capped below "ready" (90), and
  // site-wide failures that would de-index or mislead Google cap it hard.
  let score = Math.round((Object.values(categories).reduce((s, c) => s + (c.checks ? c.weight * c.score : 0), 0) / totalWeight) * 100);
  if (blocking.length) score = Math.min(score, 89);
  const CRITICAL: Record<string, number> = { 'staging-indexable': 40, 'robots-txt': 40, 'soft-404': 70, 'canonical-host': 75, 'sitemap-missing': 80 };
  for (const d of blocking) if (CRITICAL[d.kind] !== undefined) score = Math.min(score, CRITICAL[d.kind]);

  const result: VerifyResult = {
    production,
    candidate,
    tier,
    staging: Boolean(opts.staging),
    verifiedAt: new Date().toISOString(),
    score,
    pass: blocking.length === 0,
    failures: blocking.length,
    categories,
    rows: rows.sort((a, b) => a.path.localeCompare(b.path)),
    unapproved,
    approved,
    unusedRules,
    visual,
    parked: manifest.parked,
    reportFile: join(outDir, 'index.html'),
  };
  await writeJson(join(outDir, 'result.json'), result);
  await writeFile(result.reportFile, verifyHtml(result, relative(outDir, ws.screenshotsDir)));
  return result;
}

function pagePenalty(unapproved: Diff[], pages: { path: string }[], cat: Category): number {
  let penalty = 0;
  for (const p of pages) {
    const own = unapproved.filter((d) => d.path === p.path && KIND_CATEGORY[d.kind] === cat);
    if (own.some((d) => d.severity === 'block')) penalty += 1;
    else if (own.length) penalty += 0.5;
  }
  return penalty;
}
