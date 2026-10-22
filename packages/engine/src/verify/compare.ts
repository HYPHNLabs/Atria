// Pure comparison of one URL, old (baseline) against new (candidate).
// Kept free of I/O so every rule is unit-testable.
import type { BaselinePage } from '../baseline/index.ts';
import type { PageSnapshot } from '../seo.ts';
import type { Diff } from './allowlist.ts';

export type Category = 'urls' | 'seo' | 'schema' | 'links' | 'images' | 'content' | 'site' | 'visual';
export const KIND_CATEGORY: Record<string, Category> = {
  'page-missing': 'urls',
  'status-changed': 'urls',
  'url-moved': 'urls',
  'redirect-target': 'urls',
  'redirect-hops': 'urls',
  'redirect-status': 'urls',
  'gone-now-served': 'urls',
  title: 'seo',
  description: 'seo',
  robots: 'seo',
  'x-robots-tag': 'seo',
  canonical: 'seo',
  'canonical-host': 'seo',
  h1: 'seo',
  og: 'seo',
  hreflang: 'seo',
  lang: 'seo',
  'schema-type-missing': 'schema',
  'schema-invalid': 'schema',
  'link-missing': 'links',
  'alt-missing': 'images',
  'image-broken': 'images',
  'content-changed': 'content',
  'form-missing': 'content',
  'heading-missing': 'content',
  'robots-txt': 'site',
  'staging-indexable': 'site',
  'sitemap-missing': 'site',
  'sitemap-url-missing': 'site',
  'feed-missing': 'site',
  'soft-404': 'site',
  'upload-missing': 'site',
  'visual-diff': 'visual',
};

const OG_KEYS = ['og:title', 'og:description', 'og:type', 'og:image', 'og:url'];

/** Word-set overlap of two texts, 0..1 (1 = same words). */
export function textSimilarity(a: string, b: string): number {
  const words = (s: string) => new Set(s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2));
  const A = words(a);
  const B = words(b);
  if (!A.size && !B.size) return 1;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(A.size, 1);
}

/** Compare a URL on two origins: same path, and same origin once the candidate is promoted. */
export function sameUrl(oldUrl: string | null | undefined, newUrl: string | null | undefined, production: string): boolean {
  if (!oldUrl || !newUrl) return oldUrl === newUrl;
  try {
    const a = new URL(oldUrl, production);
    const b = new URL(newUrl, production);
    return a.pathname.replace(/\/$/, '') === b.pathname.replace(/\/$/, '') && a.search === b.search;
  } catch {
    return oldUrl === newUrl;
  }
}

const imgPath = (src: string) => {
  try {
    return new URL(src).pathname;
  } catch {
    return src;
  }
};

export function comparePage(
  base: BaselinePage,
  cand: { status: number; finalPath: string; chain: { status: number }[]; xRobotsTag: string | null; snapshot: PageSnapshot | null },
  production: string,
  tier: 'refresh' | 'lift',
  brokenOnOld: Set<string> = new Set(),
): Diff[] {
  const diffs: Diff[] = [];
  const add = (kind: string, key: string, o: unknown, n: unknown, severity: Diff['severity'] = 'block') => diffs.push({ path: base.path, kind, key, old: o ?? null, new: n ?? null, severity });

  // ---- URL behaviour ----
  const wasRedirect = base.chain.length > 1;
  if (wasRedirect) {
    if (cand.finalPath.replace(/\/$/, '') !== base.finalPath.replace(/\/$/, '')) add('redirect-target', base.path, base.finalPath, cand.finalPath);
    else if (cand.chain.length - 1 > 1) add('redirect-hops', base.path, base.chain.length - 1, cand.chain.length - 1, 'warn');
    else if (cand.chain[0] && ![301, 308].includes(cand.chain[0].status)) add('redirect-status', base.path, base.chain[0].status, cand.chain[0].status, 'warn');
    return diffs;
  }
  if ([404, 410].includes(base.status)) {
    if (cand.status === 200) add('gone-now-served', base.path, base.status, cand.status, 'warn');
    return diffs;
  }
  if (base.status !== 200) return diffs; // the old site was already broken here; reported in the baseline
  if (cand.status === 0 || cand.status >= 400) {
    add('page-missing', base.path, base.status, cand.status);
    return diffs;
  }
  if (cand.chain.length > 1) {
    // The page moved. Acceptable only via one permanent redirect, and only if approved.
    add('url-moved', base.path, base.path, cand.finalPath);
    if (![301, 308].includes(cand.chain[0].status)) add('redirect-status', base.path, 301, cand.chain[0].status);
  }
  if (cand.status !== 200) add('status-changed', base.path, base.status, cand.status);

  const o = base.snapshot;
  const n = cand.snapshot;
  if (!o || !n) return diffs;

  // ---- SEO head ----
  if ((o.title ?? '') !== (n.title ?? '')) add('title', 'title', o.title, n.title);
  if ((o.description ?? '') !== (n.description ?? '')) add('description', 'meta description', o.description, n.description);
  const noindex = (s: string | null) => /noindex/i.test(s ?? '');
  if (noindex(o.robots) !== noindex(n.robots)) add('robots', 'meta robots', o.robots, n.robots);
  if (noindex(base.xRobotsTag) !== noindex(cand.xRobotsTag)) add('x-robots-tag', 'X-Robots-Tag', base.xRobotsTag, cand.xRobotsTag);
  if (!sameUrl(o.canonical, n.canonical, production)) add('canonical', 'canonical', o.canonical, n.canonical);
  else if (n.canonical && o.canonical && new URL(n.canonical, production).origin !== new URL(o.canonical, production).origin)
    add('canonical-host', 'canonical', o.canonical, n.canonical); // staging host leaking into canonical
  if ((o.h1[0] ?? '') !== (n.h1[0] ?? '')) add('h1', 'h1', o.h1[0], n.h1[0], 'warn');
  for (const k of OG_KEYS) {
    const a = o.og[k];
    const b = n.og[k];
    const equal = k === 'og:url' || k === 'og:image' ? sameUrl(a, b, production) || (k === 'og:image' && Boolean(a) && Boolean(b)) : (a ?? '') === (b ?? '');
    if (a && !equal) add('og', k, a, b, k === 'og:image' ? 'warn' : 'block');
  }
  const hl = (s: PageSnapshot) => s.hreflang.map((h) => `${h.lang} ${new URL(h.href, production).pathname}`).sort().join(', ');
  if (hl(o) !== hl(n)) add('hreflang', 'hreflang', hl(o), hl(n));
  if ((o.lang ?? '') && (o.lang ?? '').split('-')[0] !== (n.lang ?? '').split('-')[0]) add('lang', 'html lang', o.lang, n.lang, 'warn');

  // ---- Structured data ----
  if (n.schemaTypes.includes('__invalid_json__')) add('schema-invalid', 'ld+json', null, 'unparseable JSON-LD');
  for (const t of o.schemaTypes) if (t !== '__invalid_json__' && !n.schemaTypes.includes(t)) add('schema-type-missing', t, t, null, ['ImageObject', 'BreadcrumbList', 'SearchAction', 'ReadAction'].includes(t) ? 'warn' : 'block');

  // ---- Links, images, content ----
  const candLinks = new Set(n.navLinks.map((l) => l.replace(/\/$/, '')));
  // A link to the page itself, or to a URL that was already broken on the
  // old site, carries no value worth preserving.
  const self = base.path.replace(/\/$/, '');
  for (const l of o.links) {
    const k = l.replace(/\/$/, '');
    if (k === self || brokenOnOld.has(k) || candLinks.has(k)) continue;
    add('link-missing', l, l, null);
  }
  const candAlts = new Set(n.images.map((i) => (i.alt ?? '').trim()).filter(Boolean));
  for (const img of o.images) {
    const alt = (img.alt ?? '').trim();
    if (alt && !candAlts.has(alt)) add('alt-missing', alt.slice(0, 80), alt, null, 'warn');
  }
  const sim = textSimilarity(o.text, n.text);
  // Refresh rebuilds layout but must keep the words; Lift must keep both.
  const threshold = tier === 'lift' ? 0.95 : 0.85;
  if (o.words > 20 && sim < threshold) add('content-changed', 'main text', `${o.words} words`, `${Math.round(sim * 100)}% of words kept`, sim < 0.6 ? 'block' : 'warn');
  const candHeadings = new Set(n.headings.map((h) => h.toLowerCase()));
  for (const h of o.headings.slice(0, 30)) if (!candHeadings.has(h.toLowerCase())) add('heading-missing', h.slice(0, 80), h, null, 'warn');
  if (o.forms > 0 && n.forms === 0) add('form-missing', 'form', o.forms, 0);
  return diffs;
}

/** Image paths the old page displayed, for a separate reachability check on the new site. */
export const imagePathsOf = (s: PageSnapshot | null) => (s ? [...new Set(s.images.map((i) => imgPath(i.src)))] : []);
