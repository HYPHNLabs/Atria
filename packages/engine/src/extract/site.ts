// Site-wide signals: navigation menus and brand (colours, fonts), read from
// the rendered homepage and its stylesheets. These seed the Refresh design.
import type * as cheerio from 'cheerio';
import { get } from '../http.ts';
import { pathOf, sameSite } from '../urls.ts';

type Item = { label: string; href: string; children: Item[] };

function menuTree($: cheerio.CheerioAPI, ul: cheerio.Cheerio<any>, origin: string, depth = 0): Item[] {
  if (depth > 3) return [];
  return ul
    .children('li')
    .map((_, li) => {
      const a = $(li).children('a').first();
      const raw = a.attr('href') ?? '';
      let href = raw;
      try {
        const abs = new URL(raw, origin).toString();
        if (sameSite(abs, origin)) href = pathOf(abs);
      } catch {}
      return { label: a.text().replace(/\s+/g, ' ').trim(), href, children: menuTree($, $(li).children('ul').first(), origin, depth + 1) };
    })
    .get()
    .filter((i: Item) => i.label);
}

export function extractMenus($: cheerio.CheerioAPI, origin: string): Record<string, Item[]> {
  const menus: Record<string, Item[]> = {};
  const pick = (scopeSel: string) => {
    let best: cheerio.Cheerio<any> | null = null;
    let bestCount = 0;
    $(scopeSel)
      .find('ul')
      .each((_, ul) => {
        const n = $(ul).children('li').length;
        if (n > bestCount && !$(ul).parents('ul').length) {
          best = $(ul);
          bestCount = n;
        }
      });
    return best;
  };
  const header = pick('header, .menu-container, nav, #masthead');
  if (header) menus.primary = menuTree($, header, origin);
  const footer = pick('footer, .site-footer, #colophon');
  if (footer) menus.footer = menuTree($, footer, origin);
  for (const k of Object.keys(menus)) if (!menus[k].length) delete menus[k];
  return menus;
}

export async function extractBrand($: cheerio.CheerioAPI, origin: string) {
  let css = $('style').map((_, el) => $(el).text()).get().join('\n');
  // The theme's main stylesheet carries most of the palette.
  const sheets = $('link[rel="stylesheet"]')
    .map((_, el) => $(el).attr('href') ?? '')
    .get()
    .filter((h) => /\/themes\/|style\.css|custom/.test(h))
    .slice(0, 3);
  for (const href of sheets) {
    const r = await get(new URL(href, origin).toString(), { accept: 'text/css' });
    if (r.status === 200) css += '\n' + r.body.slice(0, 2_000_000);
  }
  const counts = new Map<string, number>();
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    let hex = m[1].toLowerCase();
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    if (['ffffff', '000000'].includes(hex)) continue;
    counts.set(`#${hex}`, (counts.get(`#${hex}`) ?? 0) + 1);
  }
  const colors = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c]) => c);
  const fonts = new Set<string>();
  $('link[href*="fonts.googleapis.com"]').each((_, el) => {
    for (const m of ($(el).attr('href') ?? '').matchAll(/family=([^:&|]+)/g)) fonts.add(decodeURIComponent(m[1]).replace(/\+/g, ' '));
  });
  const SYSTEM = /^(inherit|initial|serif|sans-serif|monospace|system-ui|-apple-system|blinkmacsystemfont|helvetica( neue)?|arial|monaco|menlo|consolas|courier( new)?|georgia|times( new roman)?|verdana|tahoma|segoe ui|roboto|ui-[a-z-]+)$/i;
  for (const m of css.matchAll(/font-family\s*:\s*["']?([^;,"'}]+)/gi)) {
    const f = m[1].replace(/!important/i, '').trim();
    if (!SYSTEM.test(f) && !/var\(|icon|awesome|dashicons/i.test(f) && f.length < 40 && ![...fonts].some((x) => x.toLowerCase() === f.toLowerCase())) fonts.add(f);
  }
  return { colors, fonts: [...fonts].slice(0, 6) };
}
