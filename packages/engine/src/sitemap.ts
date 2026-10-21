// Sitemap discovery. WordPress sites expose sitemaps in several shapes
// (Yoast's sitemap_index.xml, core's wp-sitemap.xml, Rank Math, AIOSEO), so
// we try robots.txt first and then the known locations, and follow indexes.
import { get } from './http.ts';
import { pathOf, sameSite } from './urls.ts';

export type SitemapUrl = { loc: string; lastmod: string | null; images: string[]; sitemap: string };

const CANDIDATES = ['/sitemap_index.xml', '/wp-sitemap.xml', '/sitemap.xml', '/sitemap-index.xml'];

export function parseSitemapXml(xml: string): { kind: 'index' | 'urlset' | 'unknown'; entries: { loc: string; lastmod: string | null; images: string[] }[] } {
  const unescape = (s: string) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim();
  const cdata = (s: string) => s.replace(/^<!\[CDATA\[|\]\]>$/g, '');
  const kind = /<sitemapindex[\s>]/.test(xml) ? 'index' : /<urlset[\s>]/.test(xml) ? 'urlset' : 'unknown';
  const tag = kind === 'index' ? 'sitemap' : 'url';
  const entries = [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(([, block]) => {
    const loc = unescape(cdata(block.match(/<loc>([\s\S]*?)<\/loc>/)?.[1] ?? ''));
    const lastmod = block.match(/<lastmod>([\s\S]*?)<\/lastmod>/)?.[1]?.trim() ?? null;
    const images = [...new Set([...block.matchAll(/<image:loc>([\s\S]*?)<\/image:loc>/g)].map((m) => unescape(cdata(m[1]))))];
    return { loc, lastmod, images };
  });
  return { kind, entries: entries.filter((e) => e.loc) };
}

// The audit needs the shape of the site, not every URL: big sites are read
// up to these limits and reported as truncated.
export const MAX_SITEMAP_FILES = 25;
export const MAX_URLS = 5000;

export async function discoverSitemaps(origin: string, robotsSitemaps: string[]): Promise<{ sitemaps: string[]; urls: SitemapUrl[]; truncated: boolean; listed: number }> {
  // A subfolder install (example.com/blog) has its own sitemaps; robots.txt
  // at the domain root describes the whole domain, so it comes second.
  const subfolder = new URL(origin).pathname.replace(/\/$/, '') !== '';
  const own = CANDIDATES.map((c) => origin + c);
  const roots = [...new Set(subfolder ? [...own, ...robotsSitemaps] : [...robotsSitemaps, ...own])];
  const seen = new Set<string>();
  const urls: SitemapUrl[] = [];
  const sitemaps: string[] = [];
  let truncated = false;
  let listed = 0; // sitemap files referenced, read or not

  async function walk(url: string, depth: number): Promise<boolean> {
    if (seen.has(url) || depth > 3) return false;
    if (sitemaps.length >= MAX_SITEMAP_FILES || urls.length >= MAX_URLS) {
      truncated = true;
      return false;
    }
    seen.add(url);
    const r = await get(url, { accept: 'application/xml,text/xml' });
    if (r.status !== 200) return false;
    const parsed = parseSitemapXml(r.body);
    if (parsed.kind === 'index') {
      listed += parsed.entries.length;
      for (const e of parsed.entries) await walk(e.loc, depth + 1);
      return true;
    }
    if (parsed.kind === 'urlset') {
      const name = pathOf(url).replace(/^\//, '');
      sitemaps.push(name);
      const base = new URL(origin).pathname.replace(/\/$/, '');
      if (isMediaSitemap(name)) return true;
      for (const e of parsed.entries) if (sameSite(e.loc, origin) && new URL(e.loc).pathname.startsWith(base)) urls.push({ ...e, sitemap: name.split('/').pop()! });
      return true;
    }
    return false;
  }

  for (const root of roots) {
    const found = await walk(root, 0);
    // One working root is enough unless robots.txt listed several.
    if (found && (subfolder || !robotsSitemaps.includes(root))) break;
  }
  return { sitemaps: sitemaps.sort(), urls: urls.slice(0, MAX_URLS), truncated, listed };
}

/** Sitemaps that list media, not pages. */
export const isMediaSitemap = (name: string) => /(image|video|news)-sitemap|sitemap-(image|video|news)/i.test(name);

/** Type from the URL shape, for generic sitemap names (Jetpack's sitemap-1.xml). */
export function typeFromUrl(path: string): string {
  if (/^\/(?:[^/]+\/)?\d{4}\/\d{2}\//.test(path)) return 'post';
  if (/\/category\//.test(path)) return 'category';
  if (/\/tag\//.test(path)) return 'tag';
  if (/\/author\//.test(path)) return 'author';
  return 'page';
}

/** Guesses the content type a sitemap holds from its file name. */
export function typeFromSitemap(name: string): string {
  const n = name.toLowerCase();
  if (/^sitemap-?\d*\.xml$/.test(n)) return 'generic';
  let m = n.match(/wp-sitemap-posts-([a-z0-9_-]+?)-\d+\.xml/);
  if (m) return m[1];
  m = n.match(/wp-sitemap-taxonomies-([a-z0-9_-]+?)-\d+\.xml/);
  if (m) return m[1] === 'post_tag' ? 'tag' : m[1];
  if (/wp-sitemap-users/.test(n)) return 'author';
  m = n.match(/^([a-z0-9_-]+?)-sitemap\d*\.xml/); // Yoast / Rank Math: post-sitemap.xml, page-sitemap2.xml
  if (m) return ({ post_tag: 'tag', author: 'author', category: 'category' } as Record<string, string>)[m[1]] ?? m[1];
  m = n.match(/sitemap-([a-z0-9_-]+?)\.xml/);
  if (m) return m[1];
  return 'other';
}
