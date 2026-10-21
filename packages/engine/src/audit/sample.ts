// The audit reads a small, representative sample, never the whole site:
// the homepage, a few pages (preferring contact/about-style ones, where
// forms and widgets live), one or two of each content type, one archive.
import type { InventoryUrl } from '../manifest.ts';
import * as cheerio from 'cheerio';
import { mainContent, snapshotHtml, type PageSnapshot } from '../seo.ts';
import { get } from '../http.ts';

export const SAMPLE_MAX = 15;
const PRIORITY = /contact|about|service|pricing|book|subscribe|newsletter|shop|cart|account|team|faq/i;

export function pickSample(inventory: InventoryUrl[], max = SAMPLE_MAX): InventoryUrl[] {
  const out: InventoryUrl[] = [];
  const add = (u?: InventoryUrl) => u && !out.includes(u) && out.length < max && out.push(u);
  const home = inventory.find((i) => i.source === 'extra' && i.type === 'page') ?? inventory.find((i) => i.path === '/');
  add(home);
  const pages = inventory.filter((i) => i.type === 'page' && i !== home);
  pages.filter((p) => PRIORITY.test(p.path)).slice(0, 4).forEach(add);
  pages.slice(0, 2).forEach(add);
  const types = [...new Set(inventory.map((i) => i.type))].filter((t) => t !== 'page');
  for (const t of types) {
    const ofType = inventory.filter((i) => i.type === t).sort((a, b) => (b.lastmod ?? '').localeCompare(a.lastmod ?? ''));
    add(ofType[0]); // newest
    if (!['category', 'tag', 'author', 'archive'].includes(t)) add(ofType.at(-1)); // oldest (older templates differ)
  }
  return out;
}

export type SampledPage = { url: string; path: string; type: string; status: number; html: string; bytes: number; scripts: number; styles: number; snapshot: PageSnapshot | null };

export async function fetchSample(sample: InventoryUrl[], origin: string): Promise<SampledPage[]> {
  return Promise.all(
    sample.map(async (s) => {
      const r = await get(s.url, { accept: 'text/html' });
      const ok = r.status === 200 && (r.headers['content-type'] ?? '').includes('html');
      return {
        url: s.url,
        path: s.path,
        type: s.type,
        status: r.status,
        html: ok ? r.body : '',
        bytes: Buffer.byteLength(r.body),
        scripts: (r.body.match(/<script\b[^>]*\bsrc=/gi) ?? []).length,
        styles: (r.body.match(/<link\b[^>]*rel=["']stylesheet/gi) ?? []).length,
        snapshot: ok ? snapshotHtml(r.body, r.url, origin) : null,
      };
    }),
  );
}

/** SEO health of the sampled pages: issues to fix (or preserve) during migration. */
export function seoHealth(pages: SampledPage[]) {
  const issues: { page: string; issue: string }[] = [];
  let altTotal = 0;
  let altMissing = 0;
  const schema = new Set<string>();
  for (const p of pages) {
    const s = p.snapshot;
    if (!s) {
      issues.push({ page: p.path, issue: `HTTP ${p.status}` });
      continue;
    }
    if (!s.title) issues.push({ page: p.path, issue: 'No <title>' });
    else if (s.title.length > 65) issues.push({ page: p.path, issue: `Title is ${s.title.length} characters (Google shows ~60)` });
    if (!s.description) issues.push({ page: p.path, issue: 'No meta description' });
    if (!s.canonical) issues.push({ page: p.path, issue: 'No canonical URL' });
    if (s.h1.length === 0) issues.push({ page: p.path, issue: 'No H1' });
    if (s.h1.length > 1) issues.push({ page: p.path, issue: `${s.h1.length} H1 headings` });
    if (/noindex/i.test(s.robots ?? '')) issues.push({ page: p.path, issue: 'noindex (hidden from Google)' });
    if (!s.og['og:image']) issues.push({ page: p.path, issue: 'No social share image (og:image)' });
    s.schemaTypes.forEach((t) => schema.add(t));
    for (const img of s.images) {
      altTotal++;
      if (!img.alt?.trim()) altMissing++;
    }
  }
  return {
    pagesChecked: pages.length,
    issues,
    schemaTypes: [...schema].sort(),
    imageAltCoverage: altTotal ? Math.round(((altTotal - altMissing) / altTotal) * 100) : 100,
    avgHtmlKb: Math.round(pages.reduce((s, p) => s + p.bytes, 0) / Math.max(1, pages.length) / 1024),
    avgScripts: Math.round(pages.reduce((s, p) => s + p.scripts, 0) / Math.max(1, pages.length)),
    avgStylesheets: Math.round(pages.reduce((s, p) => s + p.styles, 0) / Math.max(1, pages.length)),
  };
}

/** The page's own content area (without theme header, footer and sidebars). */
export function contentHtml(html: string): string {
  const $ = cheerio.load(html);
  const main = mainContent($);
  main.find('header, footer, nav, aside').remove();
  return $.html(main);
}
