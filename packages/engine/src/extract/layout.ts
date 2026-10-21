// Layout outline: the page as its builder structured it (sections, columns,
// widgets), so the look skill can rebuild components instead of a flat
// document. One reader per builder; all produce the same shape.
import * as cheerio from 'cheerio';

export type Widget = { type: string; count: number };
export type Section = {
  index: number;
  role: 'hero' | 'text' | 'columns' | 'gallery' | 'cta' | 'form' | 'list' | 'media' | 'other';
  heading: string | null;
  columns: number;
  widgets: Widget[];
  images: number;
  buttons: number;
  words: number;
  background: boolean;
  html: string; // the section's own markup (raw here; cleaned by the extractor)
  cols: string[]; // per-column markup when the section has columns
  bgImage: string | null; // background image URL (builders put it in styles, not <img>)
  spans: number[]; // column widths in twelfths, when the builder states them
};

export type Playbook = 'elementor' | 'wpbakery' | 'divi' | 'bricks' | 'blocks' | 'classic';

const BRICKS_TYPES = new Set(['heading', 'text', 'image', 'button', 'icon', 'video', 'form', 'list', 'logo', 'map', 'slider', 'carousel', 'accordion', 'tabs', 'posts', 'pagination', 'svg', 'code', 'divider', 'counter', 'countdown', 'testimonials', 'alert', 'audio', 'breadcrumbs', 'search', 'sidebar', 'shortcode', 'social', 'wordpress', 'nav', 'facebook', 'instagram', 'progress', 'rating', 'team', 'timeline', 'pie', 'gallery', 'lightbox', 'animated', 'dropdown', 'toggle', 'offcanvas', 'template', 'post', 'products']);

type Reader = { sections: string; columns: string; widget: (el: any, $: cheerio.CheerioAPI) => string[] };

const READERS: Record<Exclude<Playbook, 'classic'>, Reader> = {
  elementor: {
    sections: '.elementor-section, .e-con, [data-element_type="container"], [data-element_type="section"]',
    columns: '.elementor-column, [data-element_type="column"], .e-con-inner > .e-con',
    widget: (el, $) => $(el).find('[data-widget_type]').map((_, w) => ($(w).attr('data-widget_type') ?? '').split('.')[0]).get(),
  },
  wpbakery: {
    sections: '.vc_row, .row-container, .vc_section',
    columns: '.wpb_column, .vc_column_container, .column_parent',
    widget: (el, $) =>
      $(el)
        .find('[class]')
        .map((_, w) => ($(w).attr('class') ?? '').split(/\s+/).find((c) => /^(wpb_(?!wrapper|column|content|row)|vc_(?!row|column|inner|empty|section|custom|col|row_|controls|_)|uncode_|uncode-)[a-z_-]+$/.test(c) && !/-wrapper$|-inner$|-container$/.test(c)) ?? '')
        .get()
        .filter(Boolean),
  },
  divi: {
    sections: '.et_pb_section',
    columns: '.et_pb_column',
    widget: (el, $) =>
      $(el)
        .find('.et_pb_module')
        .map((_, w) => ($(w).attr('class') ?? '').split(/\s+/).find((c) => /^et_pb_(?!module|section|row|column)[a-z_]+$/.test(c) && !/_\d+$|_wrapper$/.test(c)) ?? 'module')
        .get(),
  },
  bricks: {
    sections: '.brxe-section, section[class*="brxe-"]',
    columns: '.brxe-container > .brxe-block, .brxe-div',
    widget: (el, $) =>
      $(el)
        .find('[class*="brxe-"]')
        .map((_, w) => ($(w).attr('class') ?? '').split(/\s+/).find((c) => /^brxe-(?!section|container|block|div)/.test(c))?.replace('brxe-', '') ?? '')
        .get()
        // Bricks also adds a per-element ID class (brxe-k3x9qa): keep element types only.
        .filter((t) => t && (t.includes('-') || BRICKS_TYPES.has(t))),
  },
  blocks: {
    sections: ':scope > [class*="wp-block-"]',
    columns: '.wp-block-column',
    widget: (el, $) => {
      const own = ($(el).attr('class') ?? '').match(/wp-block-([a-z0-9-]+)/)?.[1];
      const inner = $(el).find('[class*="wp-block-"]').map((_, w) => ($(w).attr('class') ?? '').match(/wp-block-([a-z0-9-]+)/)?.[1] ?? '').get();
      return [own ?? '', ...inner].filter(Boolean);
    },
  },
};

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

function summarise($: cheerio.CheerioAPI, el: any, index: number, columnsSel: string, widgetTypes: string[]): Section {
  const node = $(el);
  const heading = squash(node.find('h1, h2, h3').first().text()) || null;
  const images = node.find('img').length;
  const buttons = node.find('a.button, a.btn, .wp-block-button a, .elementor-button, .et_pb_button, .vc_btn3, a[class*="btn"], button').length;
  const words = squash(node.text()).split(' ').filter(Boolean).length;
  const style = `${node.attr('style') ?? ''} ${node.find('[style*="background"]').first().attr('style') ?? ''}`;
  const background = /background(-image)?:\s*url|data-bg|data-background/.test(style + (node.attr('data-settings') ?? '')) || node.find('.wp-block-cover__image-background, .elementor-background-overlay, .background-element').length > 0;
  const counts = new Map<string, number>();
  for (const w of widgetTypes) counts.set(w, (counts.get(w) ?? 0) + 1);
  const widgets = [...counts].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count);
  // Columns: the shallowest level where the section really splits. Some
  // builders (Uncode, nested Elementor) wrap the real columns in one
  // full-width parent column.
  const all = node.find(columnsSel);
  const base = $(el).parents(columnsSel).length;
  let colEls = all.filter((_, c) => $(c).parents(columnsSel).length === base);
  for (let depth = base + 1; colEls.length === 1 && depth < base + 4; depth++) {
    const deeper = all.filter((_, c) => $(c).parents(columnsSel).length === depth);
    if (deeper.length > 1) colEls = deeper;
  }
  const columns = Math.min(12, Math.max(1, colEls.length));
  // Relative widths (12-column grids, or % widths) for faithful layouts.
  const spans = colEls
    .map((_, c) => {
      const cls = $(c).attr('class') ?? '';
      const m = cls.match(/\b(?:col-lg-|vc_col-(?:lg|md|sm)-|col-md-|elementor-col-|et_pb_column_)(\d+)(?:_(\d+))?/);
      if (m?.[2]) return (Number(m[1]) / Number(m[2])) * 12; // Divi 1_3
      if (m) return /elementor-col-/.test(m[0]) ? (Number(m[1]) / 100) * 12 : Number(m[1]);
      const w = ($(c).attr('style') ?? '').match(/width:\s*([\d.]+)%/);
      return w ? (Number(w[1]) / 100) * 12 : 0;
    })
    .get()
    .map((n) => Math.round(n * 10) / 10);
  const hasForm = node.find('form').length > 0;
  const role: Section['role'] =
    index === 0 && (node.find('h1').length > 0 || background) ? 'hero'
    : hasForm ? 'form'
    : images >= 4 && words < 80 ? 'gallery'
    : buttons > 0 && words < 60 ? 'cta'
    : columns > 1 ? 'columns'
    : node.find('ul, ol').length > 0 && words < 200 ? 'list'
    : node.find('iframe, video').length > 0 ? 'media'
    : words > 0 ? 'text'
    : 'other';
  const cols = colEls.length > 1 && colEls.length <= 12 ? colEls.map((_, c) => $.html(c)).get() : [];
  const bgSrc = [node.attr('style') ?? '', ...node.find('[style*="background"]').map((_, b) => $(b).attr('style') ?? '').get(), node.attr('data-bg') ?? '', node.find('[data-bg]').first().attr('data-bg') ?? '']
    .join(' ')
    .match(/url\((['"]?)([^'")]+)\1\)|^(https?:\/\/\S+)/);
  const coverImg = node.find('.wp-block-cover__image-background, .elementor-background-slideshow img, .background-element img').first().attr('src');
  const bgImage = bgSrc?.[2] ?? bgSrc?.[3] ?? coverImg ?? null;
  return { index, role, heading, columns, widgets, images, buttons, words, background: background || Boolean(bgImage), html: $.html(el), cols, spans: cols.length && spans.every((n) => n > 0) ? spans : [], bgImage };
}

export function playbookFor(builders: string[], themeType: 'block' | 'classic'): Playbook {
  const b = builders.map((x) => x.toLowerCase()).join(' ');
  if (b.includes('elementor')) return 'elementor';
  if (b.includes('wpbakery') || b.includes('uncode')) return 'wpbakery';
  if (b.includes('divi')) return 'divi';
  if (b.includes('bricks')) return 'bricks';
  if (b.includes('gutenberg') || themeType === 'block') return 'blocks';
  return 'classic';
}

/** Outline of a page's content HTML using its builder's structure. */
export function outline(contentHtml: string, playbook: Playbook): Section[] {
  const $ = cheerio.load(`<div id="atria-outline">${contentHtml}</div>`);
  const root = $('#atria-outline');
  // Builders keep a per-breakpoint copy of some blocks; outline the desktop one.
  root.find('.desktop-hidden, .hidden-lg, .vc_hidden-lg, .elementor-hidden-desktop, .et_pb_hidden_desktop, .hide-desktop, .d-lg-none, script, style, noscript').remove();
  // Structural blocks stand alone; prose blocks group into sections at H2s.
  const STRUCTURAL = /wp-block-(cover|group|columns|media-text|gallery|query|buttons|table|embed|video|image|separator|spacer|latest-posts|navigation)\b/;
  if (playbook === 'classic' || playbook === 'blocks') {
    const groups: any[][] = [[]];
    root.children().each((_, el) => {
      const cls = $(el).attr('class') ?? '';
      const structural = playbook === 'blocks' && STRUCTURAL.test(cls) && !/wp-block-(image|separator|spacer)\b/.test(cls);
      if (structural) {
        if (groups.at(-1)!.length) groups.push([]);
        groups.at(-1)!.push(el);
        groups.push([]);
        return;
      }
      if (/^h2$/i.test(el.tagName) && groups.at(-1)!.length) groups.push([]);
      groups.at(-1)!.push(el);
    });
    return groups
      .filter((g) => g.length)
      .map((g, i) => {
        const wrap = cheerio.load('<div id="g"></div>');
        for (const el of g) wrap('#g').append($.html(el));
        const types = g.flatMap((el) => {
          const block = ($(el).attr('class') ?? '').match(/wp-block-([a-z0-9-]+)/)?.[1];
          return [block ?? el.tagName];
        });
        const sec = summarise(wrap, wrap('#g')[0], i, '.wp-block-column', types);
        return { ...sec, html: wrap('#g').html() ?? '' };
      });
  }
  const reader = READERS[playbook];
  let tops = root.find(reader.sections).filter((_, el) => $(el).parents(reader.sections).length === 0);
  if (!tops.length) tops = root.children();
  return tops.map((i, el) => summarise($, el, i, reader.columns, reader.widget(el, $))).get();
}

/** CSS selector for a page's top-level sections, for screenshots in the browser. */
export function sectionSelector(playbook: Playbook): string {
  if (playbook === 'classic' || playbook === 'blocks') return 'main > *, article > *, .entry-content > *';
  const sel = READERS[playbook].sections;
  return `:is(${sel}):not(:is(${sel}) :is(${sel}))`;
}
