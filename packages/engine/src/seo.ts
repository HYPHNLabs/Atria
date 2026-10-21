// Reads everything search engines care about from a page's HTML. Baseline
// and verify both use this one function, so old and new sites are always
// measured the same way.
import * as cheerio from 'cheerio';
import type { SeoFields } from './manifest.ts';
import { pathOf, sameSite } from './urls.ts';

export type PageSnapshot = SeoFields & {
  h1: string[];
  headings: string[]; // h1–h3 text in order
  links: string[]; // internal link paths in the main content
  navLinks: string[]; // internal link paths anywhere on the page
  images: { src: string; alt: string | null }[];
  text: string; // visible main-content text, whitespace-collapsed
  words: number;
  forms: number;
  lang: string | null;
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

export function schemaTypesOf(jsonLd: unknown[]): string[] {
  const types = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    for (const t of ([] as unknown[]).concat(obj['@type'] ?? [])) if (typeof t === 'string') types.add(t);
    if (obj['@graph']) visit(obj['@graph']);
  };
  jsonLd.forEach(visit);
  return [...types].sort();
}

/** The element most likely to hold the page's own content (not chrome). */
export function mainContent($: cheerio.CheerioAPI) {
  for (const sel of ['main', 'article', '[role=main]', '.entry-content', '#content', '.post-content', '.page-content', 'body']) {
    const el = $(sel).first();
    if (el.length && squash(el.text()).length > 40) return el;
  }
  return $('body');
}

/** `origin` may list several hosts that count as this site (e.g. staging and production). */
export function snapshotHtml(html: string, pageUrl: string, origin: string | string[]): PageSnapshot {
  const origins = ([] as string[]).concat(origin);
  const internalUrl = (u: string) => origins.some((o) => sameSite(u, o));
  const $ = cheerio.load(html);
  const head = $('head');
  const meta = (key: string) => head.find(`meta[name="${key}"], meta[property="${key}"]`).first().attr('content') ?? null;
  const og: Record<string, string> = {};
  const twitter: Record<string, string> = {};
  head.find('meta[property^="og:"], meta[property^="article:"], meta[name^="og:"]').each((_, el) => {
    const k = $(el).attr('property') ?? $(el).attr('name')!;
    og[k] = $(el).attr('content') ?? '';
  });
  head.find('meta[name^="twitter:"], meta[property^="twitter:"]').each((_, el) => {
    const k = $(el).attr('name') ?? $(el).attr('property')!;
    twitter[k] = $(el).attr('content') ?? '';
  });
  const jsonLd: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      jsonLd.push(JSON.parse($(el).text()));
    } catch {
      jsonLd.push({ '@type': '__invalid_json__' });
    }
  });
  const hreflang = head
    .find('link[rel="alternate"][hreflang]')
    .map((_, el) => ({ lang: $(el).attr('hreflang') ?? '', href: $(el).attr('href') ?? '' }))
    .get();

  const internal = (scope: cheerio.Cheerio<any>) =>
    [
      ...new Set(
        scope
          .find('a[href]')
          .map((_, el) => $(el).attr('href') ?? '')
          .get()
          .filter((h) => h && !/^(#|mailto:|tel:|javascript:)/i.test(h))
          .filter((h) => internalUrl(new URL(h, pageUrl).toString()))
          .map((h) => pathOf(new URL(h, pageUrl).toString())),
      ),
    ].sort();

  const main = mainContent($);
  const mainClone = main.clone();
  mainClone.find('script, style, noscript, svg, nav, header, footer, form').remove();
  const text = squash(mainClone.text());

  return {
    title: squash(head.find('title').first().text()) || null,
    description: meta('description'),
    robots: meta('robots'),
    canonical: head.find('link[rel="canonical"]').first().attr('href') ?? null,
    og,
    twitter,
    hreflang,
    jsonLd,
    schemaTypes: schemaTypesOf(jsonLd),
    h1: $('h1').map((_, el) => squash($(el).text())).get().filter(Boolean),
    headings: main.find('h1, h2, h3').map((_, el) => squash($(el).text())).get().filter(Boolean),
    links: internal(main),
    navLinks: internal($('body')),
    images: main
      .find('img')
      .map((_, el) => {
        const src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src') || '';
        return { src: src ? new URL(src, pageUrl).toString() : '', alt: $(el).attr('alt') ?? null };
      })
      .get()
      .filter((i) => i.src && !i.src.startsWith('data:')),
    text,
    words: text ? text.split(' ').length : 0,
    // Functional forms only: site search and cookie-preference forms are chrome.
    forms: $('form').filter((_, f) => {
      const form = $(f);
      const searchOnly = form.find('input[type=search], input[name="s"]').length > 0 && form.find('textarea, input[type=email]').length === 0;
      return !searchOnly && !/gdpr|privacy-preferences|cookie/i.test(form.attr('class') ?? '');
    }).length,
    lang: $('html').attr('lang') ?? null,
  };
}
