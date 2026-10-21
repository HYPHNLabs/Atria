// Step 3: baseline. Freezes what the live site looks like to search engines
// and people BEFORE anything changes. After cutover the old site is gone, so
// this snapshot is the only reference the verifier can compare against.
//
// baseline/
//   pages/<key>.json      per-URL status, redirect chain, SEO fields, content
//   site.json             robots.txt, sitemaps, feeds, 404 behaviour, uploads
//   screenshots/<key>@<w>.png
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { get } from '../http.ts';
import type { Audit, Manifest } from '../manifest.ts';
import { snapshotHtml, type PageSnapshot } from '../seo.ts';
import { parseSitemapXml } from '../sitemap.ts';
import { fileKey, pathOf, sameSite } from '../urls.ts';
import { writeJson, type Workspace } from '../workspace.ts';
import { captureScreenshots, WIDTHS } from './screens.ts';

export type BaselinePage = {
  path: string;
  url: string;
  type: string;
  status: number;
  finalPath: string;
  chain: { url: string; status: number }[];
  xRobotsTag: string | null;
  contentType: string | null;
  snapshot: PageSnapshot | null;
  capturedAt: string;
};

export type BaselineSite = {
  origin: string;
  capturedAt: string;
  robotsTxt: string | null;
  sitemaps: Record<string, { loc: string; lastmod: string | null; images: string[] }[]>;
  feeds: Record<string, number>;
  notFound: { path: string; status: number; finalPath: string };
  uploads: string[];
  screenshotPaths: string[];
  widths: number[];
};

export async function capturePage(url: string, origin: string, type = 'page'): Promise<BaselinePage> {
  const r = await get(url, { accept: 'text/html' });
  const isHtml = (r.headers['content-type'] ?? '').includes('html');
  return {
    path: pathOf(url),
    url,
    type,
    status: r.status,
    finalPath: pathOf(r.url),
    chain: r.chain.map((h) => ({ url: h.url, status: h.status })),
    xRobotsTag: r.headers['x-robots-tag'] ?? null,
    contentType: r.headers['content-type'] ?? null,
    snapshot: r.status === 200 && isHtml ? snapshotHtml(r.body, r.url, origin) : null,
    capturedAt: new Date().toISOString(),
  };
}

/** Which URLs get screenshots: every page, plus a sample of each other type (one template each). */
export function pickScreenshotPaths(audit: Audit, perType = 3): string[] {
  const out: string[] = [];
  const byType = new Map<string, string[]>();
  for (const i of audit.inventory) byType.set(i.type, [...(byType.get(i.type) ?? []), i.path]);
  for (const [type, paths] of byType) out.push(...(type === 'page' ? paths : paths.slice(0, perType)));
  return [...new Set(out)];
}

export async function runBaseline(audit: Audit, ws: Workspace, opts: { screenshots: boolean; log: (s: string) => void; manifest?: Manifest }) {
  const { log } = opts;
  const origin = audit.origin;
  const pagesDir = join(ws.baselineDir, 'pages');
  await mkdir(pagesDir, { recursive: true });

  // Every inventoried URL, plus the paths WordPress serves that sitemaps omit.
  const extra = ['/feed/', '/page/2/'];
  const targets = [...audit.inventory.map((i) => ({ url: i.url, type: i.type })), ...extra.map((p) => ({ url: origin + p, type: 'extra' }))];
  log(`Capturing ${targets.length} URLs`);
  let done = 0;
  const pages = await Promise.all(
    targets.map(async (t) => {
      const page = await capturePage(t.url, origin, t.type);
      await writeJson(join(pagesDir, `${fileKey(page.path)}.json`), page);
      if (++done % 25 === 0) log(`  ${done}/${targets.length}`);
      return page;
    }),
  );

  // Site-level surfaces that a migration commonly drops.
  const robots = await get(origin + '/robots.txt', { accept: 'text/plain' });
  const sitemaps: BaselineSite['sitemaps'] = {};
  for (const name of audit.sitemaps) {
    const r = await get(`${origin}/${name}`, { accept: 'application/xml' });
    if (r.status === 200) sitemaps[name] = parseSitemapXml(r.body).entries.map((e) => ({ ...e, loc: pathOf(e.loc) }));
  }
  const feeds: Record<string, number> = {};
  for (const f of ['/feed/', '/comments/feed/']) feeds[f] = (await get(origin + f, { accept: 'application/rss+xml' })).status;
  const probe = `/atria-baseline-probe-${Date.now().toString(36)}/`;
  const nf = await get(origin + probe, { accept: 'text/html' });
  // Every upload path the old site served: images in sitemaps, media library
  // entries and every generated size (old links point at specific sizes).
  const uploads = new Set<string>();
  for (const i of audit.inventory) for (const img of i.images) if (sameSite(img, origin)) uploads.add(pathOf(img));
  for (const m of opts.manifest?.extraction?.media ?? []) if (sameSite(m.url, origin)) [m.path, ...m.sizes].forEach((p) => uploads.add(p));

  let screenshotPaths: string[] = [];
  if (opts.screenshots) {
    screenshotPaths = pickScreenshotPaths(audit).filter((p) => pages.find((x) => x.path === p)?.status === 200);
    log(`Screenshots: ${screenshotPaths.length} URLs × ${WIDTHS.length} widths`);
    await captureScreenshots(origin, screenshotPaths, ws.screenshotsDir, log);
  }

  const site: BaselineSite = {
    origin,
    capturedAt: new Date().toISOString(),
    robotsTxt: robots.status === 200 ? robots.body : null,
    sitemaps,
    feeds,
    notFound: { path: probe, status: nf.status, finalPath: pathOf(nf.url) },
    uploads: [...uploads].sort(),
    screenshotPaths,
    widths: [...WIDTHS],
  };
  await writeJson(join(ws.baselineDir, 'site.json'), site);

  const soft404 = nf.status === 200;
  if (soft404) log(`Note: the live site answers unknown URLs with 200 (soft 404) — the new site must return a real 404.`);
  const bad = pages.filter((p) => p.status !== 200 && p.type !== 'extra');
  if (bad.length) log(`Note: ${bad.length} inventoried URLs are not 200 on the live site: ${bad.slice(0, 5).map((p) => `${p.path} ${p.status}`).join(', ')}`);
  return { pages: pages.length, screenshots: screenshotPaths.length * WIDTHS.length, soft404 };
}
