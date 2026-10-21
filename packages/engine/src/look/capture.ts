// Design capture: reads the live design from a few rendered pages, as the
// browser computes it — not from theme files, which builders override.
// Produces design tokens (type, colour, spacing, buttons, breakpoints) and a
// screenshot of every top-level section, for faithful rebuilds.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { USER_AGENT } from '../http.ts';
import { fileKey } from '../urls.ts';

export type TypeStyle = { family: string; size: number; weight: number; lineHeight: number; letterSpacing: number; color: string; transform: string };
export type ButtonStyle = { bg: string; color: string; radius: string; padding: string; font: string; size: number; weight: number; border: string };
export type Design = {
  capturedAt: string;
  pages: string[];
  fonts: { family: string; uses: number }[];
  type: { body: TypeStyle | null; h1: TypeStyle | null; h2: TypeStyle | null; h3: TypeStyle | null; small: TypeStyle | null };
  colors: { text: string; background: string; link: string; palette: { color: string; uses: number; role: 'background' | 'text' | 'accent' }[] };
  buttons: ButtonStyle[];
  layout: { containerMax: number; sectionPaddingY: number[]; gridGaps: number[]; radius: string[] };
  breakpoints: number[];
  sectionShots: { page: string; index: number; file: string; height: number; style: SectionStyle }[];
};

/** How a section looks, read per section so the rebuild can match it. */
export type SectionStyle = {
  heading: string | null;
  align: 'left' | 'center' | 'right';
  bg: string | null;
  padY: number;
  card: { bg: string; shadow: string; radius: string; padding: string; align: string } | null;
  iconMax: number | null; // small images inside columns (icons) keep their size
};

/** Runs in the page: computed styles that define the design. */
function readDesign() {
  const cs = (el: Element | null) => (el ? getComputedStyle(el) : null);
  // The first named family in the stack (generic keywords say nothing about the brand).
  const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont|segoe ui|roboto|helvetica( neue)?|arial|inherit|initial)$/i;
  const familyOf = (stack: string) => {
    const fams = stack.split(',').map((f) => f.replace(/["']/g, '').trim()).filter(Boolean);
    return fams.find((f) => !GENERIC.test(f)) ?? 'system-ui';
  };
  const type = (el: Element | null) => {
    const s = cs(el);
    if (!s) return null;
    return {
      family: familyOf(s.fontFamily),
      size: parseFloat(s.fontSize),
      weight: Number(s.fontWeight),
      lineHeight: s.lineHeight === 'normal' ? 1.2 : Math.round((parseFloat(s.lineHeight) / parseFloat(s.fontSize)) * 100) / 100,
      letterSpacing: s.letterSpacing === 'normal' ? 0 : Math.round((parseFloat(s.letterSpacing) / parseFloat(s.fontSize)) * 1000) / 1000,
      color: s.color,
      transform: s.textTransform,
    };
  };
  const main = document.querySelector('main, article, [role=main], .entry-content, #content') ?? document.body;
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && cs(el)!.visibility !== 'hidden';
  };
  const first = (sel: string) => [...main.querySelectorAll(sel)].find(visible) ?? null;
  const typical = (sel: string) => {
    const els = [...main.querySelectorAll(sel)].filter(visible);
    if (!els.length) return null;
    const bySize = new Map<string, Element[]>();
    for (const el of els) {
      const k = cs(el)!.fontSize;
      bySize.set(k, [...(bySize.get(k) ?? []), el]);
    }
    return [...bySize.values()].sort((a, b) => b.length - a.length)[0][0];
  };

  const fonts = new Map<string, number>();
  const colors = new Map<string, { uses: number; bg: number; text: number; border: number }>();
  const bump = (c: string, k: 'bg' | 'text' | 'border', w = 1) => {
    if (!c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent') return;
    const e = colors.get(c) ?? { uses: 0, bg: 0, text: 0, border: 0 };
    e.uses += w;
    e[k] += w;
    colors.set(c, e);
  };
  for (const el of [...document.querySelectorAll('body *')].slice(0, 4000)) {
    if (!visible(el)) continue;
    const s = cs(el)!;
    const area = Math.min(50, (el.getBoundingClientRect().width * el.getBoundingClientRect().height) / 20000);
    if (el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) {
      const f = familyOf(s.fontFamily);
      fonts.set(f, (fonts.get(f) ?? 0) + 1);
      bump(s.color, 'text');
    }
    bump(s.backgroundColor, 'bg', Math.max(1, area));
    if (parseFloat(s.borderTopWidth) > 0) bump(s.borderTopColor, 'border');
  }
  // Buttons that look like buttons: a filled background (text links styled as "buttons" don't count).
  const filled = (el: Element) => {
    const bg = cs(el)!.backgroundColor;
    return bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
  };
  const buttons = [...document.querySelectorAll('a.button, a.btn, .wp-block-button__link, .elementor-button, .et_pb_button, .vc_btn3, .btn, button, input[type=submit], [class*="button"]')]
    .filter((b) => visible(b) && filled(b))
    .slice(0, 12)
    .map((b) => {
      const s = cs(b)!;
      return { bg: s.backgroundColor, color: s.color, radius: s.borderRadius, padding: s.padding, font: familyOf(s.fontFamily), size: parseFloat(s.fontSize), weight: Number(s.fontWeight), border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}` };
    });
  const containers = [...main.querySelectorAll('*')].filter(visible).map((el) => cs(el)!.maxWidth).filter((m) => m.endsWith('px')).map(parseFloat).filter((n) => n >= 600 && n <= 2000);
  const tops = [...main.children].filter(visible);
  const sectionPaddingY = tops.map((el) => parseFloat(cs(el)!.paddingTop) + parseFloat(cs(el)!.paddingBottom)).filter((n) => n > 0);
  const gaps = [...main.querySelectorAll('*')].filter(visible).map((el) => parseFloat(cs(el)!.columnGap)).filter((n) => n > 0 && n < 200);
  const radius = [...main.querySelectorAll('img, a, button, div')].filter(visible).map((el) => cs(el)!.borderRadius).filter((r) => r !== '0px');
  const breakpoints = new Set<number>();
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin stylesheet
    }
    for (const r of [...rules]) {
      const m = r instanceof CSSMediaRule ? r.conditionText.match(/(?:min|max)-width:\s*(\d+)px/g) : null;
      for (const x of m ?? []) breakpoints.add(Number(x.match(/\d+/)![0]));
    }
  }
  return {
    fonts: [...fonts].map(([family, uses]) => ({ family, uses })),
    // The typical style per level: the most common size among visible
    // headings, not the first one (often an oversized display heading).
    type: { body: type(typical('p')), h1: type(typical('h1') ?? document.querySelector('h1')), h2: type(typical('h2')), h3: type(typical('h3')), small: type(first('small, figcaption, .wp-caption-text')) },
    colors: { text: cs(document.body)!.color, background: cs(document.body)!.backgroundColor, link: cs(first('p a') ?? first('a'))?.color ?? '', all: [...colors].map(([color, v]) => ({ color, ...v })) },
    buttons,
    layout: { containers, sectionPaddingY, gaps, radius },
    breakpoints: [...breakpoints],
  };
}

const mode = <T>(xs: T[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(JSON.stringify(x), (m.get(JSON.stringify(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([k]) => JSON.parse(k) as T);
};

export async function captureDesign(origin: string, paths: string[], outDir: string, sectionSelector: string, log: (s: string) => void): Promise<Design> {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const shotsDir = join(outDir, 'sections');
  await mkdir(shotsDir, { recursive: true });
  const raw: ReturnType<typeof readDesign>[] = [];
  const sectionShots: Design['sectionShots'] = [];
  try {
    const page: Page = await (await browser.newContext({ userAgent: USER_AGENT, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage();
    for (const path of paths) {
      try {
        await page.goto(origin + path, { waitUntil: 'load', timeout: 30000 });
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight && y < 15000; y += 700) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 100));
          }
          window.scrollTo(0, 0);
        });
        await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
        raw.push(await page.evaluate(readDesign));
        // One screenshot per top-level section: the reference for faithful rebuilds.
        const sections = await page.$$(sectionSelector);
        let i = 0;
        for (const el of sections) {
          const box = await el.boundingBox();
          if (!box || box.height < 40) continue;
          const file = join(shotsDir, `${fileKey(path)}--${String(i).padStart(2, '0')}.png`);
          await el.screenshot({ path: file }).catch(() => {});
          const style = (await el.evaluate((node) => {
            const cs = (e: Element) => getComputedStyle(e);
            const h = node.querySelector('h1, h2, h3');
            const filled = (e: Element) => !['rgba(0, 0, 0, 0)', 'transparent'].includes(cs(e).backgroundColor);
            // A "card": a column-like block with its own background or shadow.
            const card = [...node.querySelectorAll('div')].find((d) => {
              const r = d.getBoundingClientRect();
              const st = cs(d);
              return r.width > 120 && r.width < node.getBoundingClientRect().width * 0.6 && r.height > 120 && (st.boxShadow !== 'none' || (filled(d) && st.backgroundColor !== cs(node).backgroundColor));
            });
            const smallImgs = [...node.querySelectorAll('img')].map((im) => im.getBoundingClientRect().width).filter((w) => w > 0 && w <= 160);
            return {
              heading: h ? (h.textContent ?? '').replace(/\s+/g, ' ').trim() : null,
              align: (h ? cs(h).textAlign : cs(node).textAlign).replace('start', 'left').replace('end', 'right') as 'left' | 'center' | 'right',
              bg: filled(node) ? cs(node).backgroundColor : null,
              padY: parseFloat(cs(node).paddingTop) + parseFloat(cs(node).paddingBottom),
              card: card ? { bg: cs(card).backgroundColor, shadow: cs(card).boxShadow, radius: cs(card).borderRadius, padding: cs(card).padding, align: cs(card).textAlign } : null,
              iconMax: smallImgs.length >= 2 ? Math.round(Math.max(...smallImgs)) : null,
            };
          })) as SectionStyle;
          sectionShots.push({ page: path, index: i, file, height: Math.round(box.height), style });
          if (++i >= 20) break;
        }
        log(`  design read: ${path} (${i} sections)`);
      } catch (err) {
        log(`  design capture failed for ${path}: ${(err as Error).message.split('\n')[0]}`);
      }
    }
  } finally {
    await browser.close();
  }

  // Merge pages: the most common value wins (one page's oddity doesn't set the system).
  const fontUses = new Map<string, number>();
  for (const r of raw) for (const f of r.fonts) fontUses.set(f.family, (fontUses.get(f.family) ?? 0) + f.uses);
  const colorUses = new Map<string, { uses: number; bg: number; text: number; border: number }>();
  for (const r of raw)
    for (const c of r.colors.all) {
      const e = colorUses.get(c.color) ?? { uses: 0, bg: 0, text: 0, border: 0 };
      e.uses += c.uses;
      e.bg += c.bg;
      e.text += c.text;
      e.border += c.border;
      colorUses.set(c.color, e);
    }
  const pick = <K extends keyof Design['type']>(k: K) => mode(raw.map((r) => r.type[k]).filter(Boolean) as TypeStyle[])[0] ?? null;
  const palette = [...colorUses]
    .sort((a, b) => b[1].uses - a[1].uses)
    .slice(0, 12)
    .map(([color, v]) => ({ color, uses: Math.round(v.uses), role: (v.bg > v.text + v.border ? 'background' : v.text >= v.border ? 'text' : 'accent') as 'background' | 'text' | 'accent' }));
  return {
    capturedAt: new Date().toISOString(),
    pages: paths,
    fonts: [...fontUses].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([family, uses]) => ({ family, uses })),
    type: { body: pick('body'), h1: pick('h1'), h2: pick('h2'), h3: pick('h3'), small: pick('small') },
    colors: { text: mode(raw.map((r) => r.colors.text))[0] ?? '', background: mode(raw.map((r) => r.colors.background))[0] ?? '', link: mode(raw.map((r) => r.colors.link))[0] ?? '', palette },
    buttons: mode(raw.flatMap((r) => r.buttons)).slice(0, 4),
    layout: {
      containerMax: mode(raw.flatMap((r) => r.layout.containers))[0] ?? 1200,
      sectionPaddingY: mode(raw.flatMap((r) => r.layout.sectionPaddingY)).slice(0, 3),
      gridGaps: mode(raw.flatMap((r) => r.layout.gaps)).slice(0, 3),
      radius: mode(raw.flatMap((r) => r.layout.radius)).slice(0, 3),
    },
    breakpoints: [...new Set(raw.flatMap((r) => r.breakpoints))].filter((b) => b >= 320 && b <= 1920).sort((a, b) => a - b),
    sectionShots,
  };
}
