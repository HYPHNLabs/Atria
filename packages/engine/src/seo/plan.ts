// SEO plan: everything search engines know about the old site, as a list of
// decisions the migration must honour. Built from the frozen baseline, plus
// two optional owner exports: a redirect plugin's rules and Search Console's
// indexed pages (URLs Google knows that the sitemaps may not).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { BaselinePage, BaselineSite } from '../baseline/index.ts';
import type { Audit } from '../manifest.ts';
import { pathOf, sameSite } from '../urls.ts';
import { readJson, type Workspace } from '../workspace.ts';

export type UrlDecision = {
  path: string;
  type: string;
  status: number;
  action: 'keep' | 'redirect' | 'gone' | 'review';
  target: string | null;
  title: string | null;
  description: string | null;
  canonical: string | null;
  robots: string | null;
  schemaTypes: string[];
  hreflang: number;
};
export type Redirect = { from: string; to: string; status: number; source: 'site' | 'plugin' | 'search-console' };
export type Issue = { id: string; severity: 'high' | 'warn' | 'info'; title: string; paths: string[]; choice: string };

export type SeoPlan = {
  origin: string;
  frozenAt: string;
  scoped: boolean;
  urls: UrlDecision[];
  redirects: Redirect[];
  sitemaps: { name: string; urls: number }[];
  sitemapIndex: string | null;
  robots: { present: boolean; sitemapRefs: string[]; blocksAll: boolean };
  feeds: Record<string, number>;
  rules: { https: boolean | null; www: string; trailingSlash: string; notFound: number };
  schemaTypes: string[];
  issues: Issue[];
  searchConsole: { urls: number; notInBaseline: { path: string; clicks: number }[] } | null;
};

/** Minimal CSV reader (quoted fields, commas, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') row.push(cell), (cell = '');
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      (row = []), (cell = '');
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const col = (header: string[], ...names: RegExp[]) => header.findIndex((h) => names.some((n) => n.test(h.trim().toLowerCase())));

/** Redirect plugin export (Redirection, Rank Math, Yoast Premium): source → target. */
export function parseRedirectCsv(text: string, origin: string): Redirect[] {
  const [header, ...rows] = parseCsv(text);
  const src = col(header, /^source/, /^from/, /^url$/, /^old/);
  const dst = col(header, /^target/, /^to/, /^destination/, /^new/, /action_data/);
  const code = col(header, /code/, /^type$/, /status/);
  const regex = col(header, /regex/);
  if (src < 0 || dst < 0) throw new Error('Redirect CSV needs source and target columns');
  return rows
    .filter((r) => r[src] && r[dst] && !(regex >= 0 && /^(1|true|yes)$/i.test(r[regex] ?? '')))
    .map((r) => ({
      from: pathOf(new URL(r[src].trim(), origin).toString()),
      to: sameSite(new URL(r[dst].trim(), origin).toString(), origin) ? pathOf(new URL(r[dst].trim(), origin).toString()) : r[dst].trim(),
      status: Number(r[code]) || 301,
      source: 'plugin' as const,
    }));
}

/** Search Console "Pages" export: URL + clicks. */
export function parseSearchConsoleCsv(text: string, origin: string): { path: string; clicks: number }[] {
  const [header, ...rows] = parseCsv(text);
  const url = col(header, /top pages/, /^page/, /^url/, /^address/);
  const clicks = col(header, /^clicks/);
  if (url < 0) throw new Error('Search Console CSV needs a page/URL column');
  return rows
    .filter((r) => /^https?:\/\//.test(r[url] ?? '') && sameSite(r[url], origin))
    .map((r) => ({ path: pathOf(r[url].trim()), clicks: Number((r[clicks] ?? '0').replace(/,/g, '')) || 0 }));
}

export async function buildSeoPlan(audit: Audit, ws: Workspace, opts: { redirectsCsv?: string; searchConsoleCsv?: string; scoped: boolean }): Promise<SeoPlan> {
  const origin = audit.origin;
  const site = await readJson<BaselineSite>(join(ws.baselineDir, 'site.json'));
  const dir = join(ws.baselineDir, 'pages');
  const pages = await Promise.all((await readdir(dir)).filter((f) => f.endsWith('.json')).map((f) => readJson<BaselinePage>(join(dir, f))));
  const norm = (p: string) => p.replace(/\/$/, '') || '/';

  // ---- URL decisions ----
  const urls: UrlDecision[] = pages
    .filter((p) => !p.path.startsWith('/feed'))
    .map((p) => {
      const s = p.snapshot;
      const redirected = p.chain.length > 1;
      const action: UrlDecision['action'] = redirected ? 'redirect' : p.status === 200 ? 'keep' : [404, 410].includes(p.status) ? 'gone' : 'review';
      return {
        path: p.path,
        type: p.type,
        status: p.status,
        action,
        target: redirected ? p.finalPath : null,
        title: s?.title ?? null,
        description: s?.description ?? null,
        canonical: s?.canonical ?? null,
        robots: s?.robots ?? null,
        schemaTypes: s?.schemaTypes ?? [],
        hreflang: s?.hreflang.length ?? 0,
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  // ---- redirects: the site's own, the plugin's, and suggestions from Google's view ----
  const redirects: Redirect[] = urls.filter((u) => u.action === 'redirect' && u.target && norm(u.target) !== norm(u.path)).map((u) => ({ from: u.path, to: u.target!, status: 301, source: 'site' }));
  if (opts.redirectsCsv) {
    for (const r of parseRedirectCsv(await readFile(opts.redirectsCsv, 'utf8'), origin)) if (!redirects.some((x) => x.from === r.from)) redirects.push(r);
  }
  let searchConsole: SeoPlan['searchConsole'] = null;
  if (opts.searchConsoleCsv) {
    const gsc = parseSearchConsoleCsv(await readFile(opts.searchConsoleCsv, 'utf8'), origin);
    const known = new Set(urls.map((u) => norm(u.path)));
    const notInBaseline = gsc.filter((g) => !known.has(norm(g.path))).sort((a, b) => b.clicks - a.clicks);
    searchConsole = { urls: gsc.length, notInBaseline };
  }

  // ---- issues: each one is preserve-or-fix ----
  const live = pages.filter((p) => p.status === 200 && p.chain.length === 1 && p.snapshot);
  const issues: Issue[] = [];
  const add = (id: string, severity: Issue['severity'], title: string, paths: string[], choice: string) => paths.length && issues.push({ id, severity, title, paths, choice });
  const groupBy = (key: (p: BaselinePage) => string | null) => {
    const m = new Map<string, string[]>();
    for (const p of live) {
      const k = key(p);
      if (k) m.set(k, [...(m.get(k) ?? []), p.path]);
    }
    return [...m.values()].filter((v) => v.length > 1).flat();
  };
  add('duplicate-titles', 'warn', 'Pages share the same title', groupBy((p) => p.snapshot!.title), 'Preserve as-is, or write distinct titles during migration');
  add('duplicate-descriptions', 'info', 'Pages share the same meta description', groupBy((p) => p.snapshot!.description), 'Preserve, or write distinct descriptions');
  add('missing-description', 'warn', 'No meta description', live.filter((p) => !p.snapshot!.description).map((p) => p.path), 'Preserve (Google writes its own), or add descriptions');
  add('long-title', 'info', 'Title longer than ~60 characters', live.filter((p) => (p.snapshot!.title ?? '').length > 65).map((p) => p.path), 'Preserve (ranking-safe), or shorten');
  add('missing-canonical', 'warn', 'No canonical URL', live.filter((p) => !p.snapshot!.canonical).map((p) => p.path), 'Add self-referencing canonicals (recommended, low risk)');
  add(
    'canonical-elsewhere',
    'high',
    'Canonical points to a different URL',
    live.filter((p) => p.snapshot!.canonical && norm(pathOf(new URL(p.snapshot!.canonical, origin).toString())) !== norm(p.path)).map((p) => p.path),
    'Preserve exactly (deliberate consolidation) unless it is a mistake',
  );
  add('noindex', 'high', 'Hidden from Google (noindex)', live.filter((p) => /noindex/i.test(`${p.snapshot!.robots} ${p.xRobotsTag ?? ''}`)).map((p) => p.path), 'Preserve noindex exactly; check it is intended');
  add('multiple-h1', 'info', 'More than one H1', live.filter((p) => p.snapshot!.h1.length > 1).map((p) => p.path), 'Preserve, or keep one H1 in the new templates');
  add('missing-h1', 'warn', 'No H1', live.filter((p) => p.snapshot!.h1.length === 0).map((p) => p.path), 'Add the page title as H1 in the new templates');
  add('missing-og-image', 'info', 'No social share image', live.filter((p) => !p.snapshot!.og['og:image']).map((p) => p.path), 'Preserve, or add a default share image');
  const altMissing = live.filter((p) => p.snapshot!.images.some((i) => !i.alt?.trim())).map((p) => p.path);
  add('image-alt', 'info', 'Images without alt text', altMissing, 'Preserve, or add alt text during migration');
  const brokenTargets = new Set(pages.filter((p) => p.status >= 400).map((p) => norm(p.path)));
  add('broken-links', 'warn', 'Pages linking to URLs that are already broken', live.filter((p) => p.snapshot!.navLinks.some((l) => brokenTargets.has(norm(l)))).map((p) => p.path), 'Fix the links, or redirect the broken targets');
  add('redirect-chains', 'warn', 'Redirect chains (more than one hop)', pages.filter((p) => p.chain.length > 2).map((p) => p.path), 'Collapse to a single 301 on the new site (recommended)');
  if (site.notFound.status === 200) add('soft-404', 'high', 'Unknown URLs return 200 (soft 404)', [site.notFound.path], 'The new site returns a real 404 (always fixed)');
  if (searchConsole?.notInBaseline.length)
    add('gsc-unknown', 'high', 'URLs Google knows that the site no longer lists', searchConsole.notInBaseline.slice(0, 50).map((g) => g.path), 'Redirect each to its best match, or let it 404 (decide per URL; clicks shown in the report)');

  const host = audit.host as Record<string, unknown>;
  const sitemapRefs = [...(site.robotsTxt ?? '').matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => pathOf(m[1]).replace(/^\//, ''));
  return {
    origin,
    frozenAt: site.capturedAt,
    scoped: opts.scoped,
    urls,
    redirects,
    sitemaps: Object.entries(site.sitemaps).map(([name, list]) => ({ name, urls: list.length })),
    sitemapIndex: sitemapRefs.find((n) => !(n in site.sitemaps)) ?? null,
    robots: { present: Boolean(site.robotsTxt), sitemapRefs, blocksAll: /user-agent:\s*\*[\s\S]*?disallow:\s*\/\s*$/im.test(site.robotsTxt ?? '') },
    feeds: site.feeds,
    rules: { https: (host.httpsRedirect as boolean | null) ?? null, www: String(host.wwwBehaviour ?? 'unknown'), trailingSlash: String(host.trailingSlash ?? 'unknown'), notFound: site.notFound.status },
    schemaTypes: [...new Set(live.flatMap((p) => p.snapshot!.schemaTypes))].filter((t) => t !== '__invalid_json__').sort(),
    issues,
    searchConsole,
  };
}
