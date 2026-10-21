// Component plan and design tokens. Sections across the site are grouped by
// shape (role, columns, media, background) into a small set of components;
// tokens come from the captured design (faithful) or a cleaned-up system
// built from the brand (refresh).
import type { ContentEntry } from '../manifest.ts';
import type { Design } from './capture.ts';

export type Component = {
  id: string;
  name: string;
  role: string;
  uses: number;
  pages: string[];
  columns: number;
  hasImages: boolean;
  hasButtons: boolean;
  background: boolean;
  widgets: string[];
  shots: string[];
};

const NAMES: Record<string, string> = { hero: 'Hero', text: 'Prose', columns: 'Columns', gallery: 'Gallery', cta: 'CallToAction', form: 'FormBlock', list: 'List', media: 'Media', other: 'Block' };

export function componentKey(s: { role: string; columns: number; images: number; buttons: number; background: boolean }) {
  const cols = s.columns >= 4 ? '4+' : String(s.columns);
  return `${s.role}|${s.role === 'columns' || s.role === 'gallery' ? cols : ''}|${s.images > 0 ? 'img' : ''}|${s.background ? 'bg' : ''}`;
}

export function planComponents(entries: ContentEntry[], shots: Design['sectionShots']): Component[] {
  const groups = new Map<string, Component>();
  for (const e of entries) {
    if (e.layout.length < 2) continue; // prose pages use the article template
    for (const s of e.layout) {
      if (!s.html && s.role === 'other') continue;
      const key = componentKey(s);
      const [role, cols, img, bg] = key.split('|');
      const g =
        groups.get(key) ??
        ({
          id: key.replace(/\|+/g, '-').replace(/-$/, '').replace(/\+/, 'plus'),
          name: `${NAMES[role] ?? 'Block'}${cols ? cols.replace('+', 'Plus') + 'Col' : ''}${img && role !== 'gallery' ? 'Media' : ''}${bg ? 'Banner' : ''}`,
          role,
          uses: 0,
          pages: [],
          columns: s.columns,
          hasImages: Boolean(img),
          hasButtons: false,
          background: Boolean(bg),
          widgets: [],
          shots: [],
        } satisfies Component);
      g.uses++;
      g.hasButtons ||= s.buttons > 0;
      if (!g.pages.includes(e.path)) g.pages.push(e.path);
      for (const w of s.widgets.slice(0, 4)) if (!g.widgets.includes(w.type)) g.widgets.push(w.type);
      const shot = shots.find((x) => x.page === e.path && x.index === s.index);
      if (shot && g.shots.length < 3) g.shots.push(shot.file);
      groups.set(key, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.uses - a.uses);
}

const rgbToHex = (c: string) => {
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/);
  if (!m) return c.startsWith('#') ? c : null;
  if (m[4] !== undefined && Number(m[4]) < 0.5) return null;
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
};
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
};
const sat = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  return Math.max(r, g, b) - Math.min(r, g, b);
};

export type Tokens = {
  mode: 'faithful' | 'refresh';
  fontHeading: string;
  fontBody: string;
  sizes: { body: number; h1: number; h2: number; h3: number };
  weights: { heading: number; body: number };
  lineHeight: { body: number; heading: number };
  tracking: { heading: number };
  colors: { ink: string; muted: string; ground: string; surface: string; primary: string; onPrimary: string; line: string };
  radius: { button: string; card: string };
  container: number;
  sectionY: number;
  gap: number;
};

export function deriveTokens(d: Design, mode: 'faithful' | 'refresh', brandFonts: string[]): Tokens {
  const hexes = d.colors.palette.map((p) => ({ ...p, hex: rgbToHex(p.color) })).filter((p) => p.hex) as (Design['colors']['palette'][number] & { hex: string })[];
  const ground = rgbToHex(d.colors.background) ?? '#ffffff';
  const ink = rgbToHex(d.type.body?.color ?? d.colors.text) ?? '#1c1917';
  const btn = d.buttons.find((b) => rgbToHex(b.bg));
  const accent = (btn && rgbToHex(btn.bg)) ?? hexes.filter((h) => sat(h.hex) > 0.25).sort((a, b) => b.uses - a.uses)[0]?.hex ?? rgbToHex(d.colors.link) ?? '#2563eb';
  const surface = hexes.find((h) => h.role === 'background' && h.hex !== ground && lum(h.hex) > 0.8)?.hex ?? '#f6f6f5';
  const heading = d.type.h1?.family || d.type.h2?.family || brandFonts[0] || 'Inter';
  const body = d.type.body?.family || brandFonts[1] || 'Inter';
  if (mode === 'faithful') {
    return {
      mode,
      fontHeading: heading,
      fontBody: body,
      sizes: { body: d.type.body?.size ?? 16, h1: d.type.h1?.size ?? 48, h2: d.type.h2?.size ?? 32, h3: d.type.h3?.size ?? 22 },
      weights: { heading: d.type.h2?.weight ?? d.type.h1?.weight ?? 600, body: d.type.body?.weight ?? 400 },
      lineHeight: { body: d.type.body?.lineHeight ?? 1.6, heading: d.type.h2?.lineHeight ?? 1.2 },
      tracking: { heading: d.type.h1?.letterSpacing ?? 0 },
      colors: { ink, muted: '#6b6b6b', ground, surface, primary: accent, onPrimary: (btn && rgbToHex(btn.color)) ?? (lum(accent) > 0.5 ? '#111111' : '#ffffff'), line: '#e5e5e5' },
      radius: { button: btn?.radius ?? '6px', card: d.layout.radius[0] ?? '8px' },
      container: d.layout.containerMax,
      sectionY: Math.round((d.layout.sectionPaddingY[0] ?? 96) / 2),
      gap: d.layout.gridGaps[0] ?? 32,
    };
  }
  // Refresh: same brand, cleaner system (modular type scale, generous spacing, soft radii).
  const base = 17;
  return {
    mode,
    fontHeading: heading,
    fontBody: body,
    sizes: { body: base, h1: Math.round(base * 3.2), h2: Math.round(base * 2.1), h3: Math.round(base * 1.4) },
    weights: { heading: 600, body: 400 },
    lineHeight: { body: 1.65, heading: 1.12 },
    tracking: { heading: -0.02 },
    colors: { ink: lum(ink) < 0.05 ? ink : '#18181b', muted: '#5f5f66', ground: '#ffffff', surface: '#f6f6f7', primary: accent, onPrimary: lum(accent) > 0.5 ? '#111111' : '#ffffff', line: '#e7e7ea' },
    radius: { button: '999px', card: '16px' },
    container: 1200,
    sectionY: 96,
    gap: 32,
  };
}

export function tokensCss(t: Tokens): string {
  return `/* Generated by Atria (${t.mode}). Edit freely: every component reads these. */
:root {
  --atria-font-heading: '${t.fontHeading}', ui-sans-serif, system-ui, sans-serif;
  --atria-font-body: '${t.fontBody}', ui-sans-serif, system-ui, sans-serif;
  --atria-size-body: ${t.sizes.body}px;
  --atria-size-h1: clamp(${Math.round(t.sizes.h1 * 0.65)}px, 5vw, ${t.sizes.h1}px);
  --atria-size-h2: clamp(${Math.round(t.sizes.h2 * 0.6)}px, 4vw, ${t.sizes.h2}px);
  --atria-size-h3: ${t.sizes.h3}px;
  --atria-weight-heading: ${t.weights.heading};
  --atria-weight-body: ${t.weights.body};
  --atria-lh-body: ${t.lineHeight.body};
  --atria-lh-heading: ${t.lineHeight.heading};
  --atria-tracking-heading: ${t.tracking.heading}em;
  --atria-ink: ${t.colors.ink};
  --atria-muted: ${t.colors.muted};
  --atria-ground: ${t.colors.ground};
  --atria-surface: ${t.colors.surface};
  --atria-primary: ${t.colors.primary};
  --atria-on-primary: ${t.colors.onPrimary};
  --atria-line: ${t.colors.line};
  --atria-radius-button: ${t.radius.button};
  --atria-radius-card: ${t.radius.card};
  --atria-container: ${t.container}px;
  --atria-section-y: ${t.sectionY}px;
  --atria-gap: ${t.gap}px;
}
`;
}

/** Google Fonts URL for the token fonts (system stacks need none). */
export function googleFontsUrl(t: Tokens): string | null {
  const fams = [...new Set([t.fontHeading, t.fontBody])].filter((f) => f && !/^(system-ui|sans-serif|serif)$/i.test(f));
  if (!fams.length) return null;
  return `https://fonts.googleapis.com/css2?${fams.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500;600;700`).join('&')}&display=swap`;
}
