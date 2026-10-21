// Turns a page's content element into portable HTML and Markdown: no theme
// classes, inline styles, scripts or builder wrappers; internal links made
// root-relative; lazy images resolved; forms replaced by placeholders that
// point at the extracted form definition.
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import type { FormDef } from '../manifest.ts';
import { pathOf, sameSite } from '../urls.ts';

const KEEP_ATTRS: Record<string, string[]> = {
  a: ['href', 'title', 'target', 'rel'],
  img: ['src', 'alt', 'width', 'height', 'title', 'srcset', 'sizes'],
  iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen'],
  video: ['src', 'poster', 'controls'],
  source: ['src', 'type', 'srcset'],
  td: ['colspan', 'rowspan'],
  th: ['colspan', 'rowspan', 'scope'],
  ol: ['start'],
  blockquote: ['cite'],
};

/** Raw page-builder shortcodes in REST output mean the content was never rendered. */
export const hasRawShortcodes = (html: string) => /\[(vc_|et_pb_|fusion_|cs_|av_|uncode_|mk_|ux_|fl_builder)[a-z_]*[\s\]]/i.test(html);

export function detectFormProvider(action: string, cls: string): string {
  const s = `${action} ${cls}`.toLowerCase();
  if (/wpcf7/.test(s)) return 'Contact Form 7';
  if (/kit\.com|convertkit|formkit/.test(s)) return 'Kit (ConvertKit)';
  if (/list-manage\.com|mailchimp|mc4wp/.test(s)) return 'Mailchimp';
  if (/hsforms|hubspot/.test(s)) return 'HubSpot';
  if (/gform/.test(s)) return 'Gravity Forms';
  if (/wpforms/.test(s)) return 'WPForms';
  if (/fluentform|ff-/.test(s)) return 'Fluent Forms';
  if (/formspree/.test(s)) return 'Formspree';
  if (/elementor-form/.test(s)) return 'Elementor Forms';
  if (/search|role=search/.test(s)) return 'search';
  return 'unknown';
}

/** Forms whose provider receives submissions directly keep working on a static site. */
export const externallyHosted = (provider: string) => ['Kit (ConvertKit)', 'Mailchimp', 'HubSpot', 'Formspree'].includes(provider);

/** The identity of a form across pages: provider, action and visible field names. */
function signatureOf($: cheerio.CheerioAPI, f: cheerio.Cheerio<any>, provider: string): string {
  const action = (f.attr('action') ?? '').replace(/[?#].*/, '');
  const names = f
    .find('input, select, textarea')
    .filter((_, x) => !['hidden', 'submit', 'button'].includes(($(x).attr('type') ?? '').toLowerCase()))
    .map((_, x) => $(x).attr('name') ?? $(x).attr('id') ?? '')
    .get();
  return `${provider}|${action}|${names.join(',')}`;
}

export function extractForms($: cheerio.CheerioAPI, scope: cheerio.Cheerio<any>, pagePath: string, placement: 'site' | 'content' = 'content'): FormDef[] {
  const forms: FormDef[] = [];
  scope.find('form').each((i, el) => {
    const f = $(el);
    const action = f.attr('action') ?? '';
    const onlySearch = f.find('input[type=search], input[name="s"]').length > 0 && f.find('textarea, input[type=email]').length === 0;
    const provider = onlySearch ? 'search' : detectFormProvider(action, `${f.attr('class') ?? ''} ${f.attr('role') ?? ''} ${f.attr('id') ?? ''}`);
    if (provider === 'search' || /gdpr|privacy-preferences|cookie/i.test(f.attr('class') ?? '')) return;
    const fields = f
      .find('input, select, textarea')
      .filter((_, x) => !['hidden', 'submit', 'button'].includes(($(x).attr('type') ?? '').toLowerCase()))
      .map((_, x) => {
        const node = $(x);
        const id = node.attr('id');
        const label = (id && $(`label[for="${id}"]`).first().text().trim()) || node.attr('aria-label') || node.attr('placeholder') || node.closest('label').text().trim() || null;
        return {
          name: node.attr('name') ?? id ?? `field_${i}`,
          type: x.tagName === 'select' ? 'select' : x.tagName === 'textarea' ? 'textarea' : (node.attr('type') ?? 'text').toLowerCase(),
          label: label ? label.replace(/\s+/g, ' ').slice(0, 120) : null,
          required: node.is('[required]') || node.attr('aria-required') === 'true' || /required/.test(node.attr('class') ?? ''),
          options: x.tagName === 'select' ? node.find('option').map((_, o) => $(o).text().trim()).get() : [],
        };
      })
      .get();
    const submit = f.find('button[type=submit], input[type=submit], button:not([type])').first();
    const signature = signatureOf($, f, provider);
    const absAction = action ? new URL(action, `https://placeholder.invalid${pagePath}`).toString() : null;
    forms.push({
      id: signature,
      plugin: provider,
      // Only an external provider's action is kept; a same-site action pointed at WordPress.
      action: absAction && !absAction.startsWith('https://placeholder.invalid') ? absAction : null,
      method: (f.attr('method') ?? 'post').toLowerCase(),
      placement,
      hidden: externallyHosted(provider)
        ? f.find('input[type=hidden]').map((_, h) => ({ name: $(h).attr('name') ?? '', value: $(h).attr('value') ?? '' })).get().filter((h) => h.name)
        : [],
      foundOn: [pagePath],
      fields,
      submitLabel: (submit.attr('value') ?? submit.text()).trim() || null,
    });
  });
  return forms;
}

const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
td.keep(['iframe', 'video', 'table'] as never);
td.addRule('atria-form', {
  filter: (node) => node.nodeName === 'DIV' && (node as HTMLElement).getAttribute?.('data-atria-form') !== null && (node as HTMLElement).hasAttribute?.('data-atria-form'),
  replacement: (_c, node) => `\n\n<!-- atria:form ${(node as HTMLElement).getAttribute('data-atria-form')} -->\n\n`,
});

export function cleanContent(html: string, pageUrl: string, origin: string, formIds: Map<string, string>) {
  const $ = cheerio.load(`<div id="atria-root">${html}</div>`);
  const root = $('#atria-root');
  root.find('script, style, noscript, link, meta, svg.icon, .screen-reader-text, [aria-hidden="true"]:not(img)').remove();
  // Builders duplicate blocks per breakpoint and hide one copy. Keep the
  // desktop version (Uncode, WPBakery, Elementor, Divi, Bootstrap themes).
  root.find('.desktop-hidden, .hidden-lg, .vc_hidden-lg, .elementor-hidden-desktop, .et_pb_hidden_desktop, .hide-desktop, .d-lg-none').remove();

  // Forms become placeholders keyed to the extracted definition.
  root.find('form').each((_, el) => {
    const f = $(el);
    const onlySearch = f.find('input[type=search], input[name="s"]').length > 0 && f.find('textarea, input[type=email]').length === 0;
    const provider = onlySearch ? 'search' : detectFormProvider(f.attr('action') ?? '', `${f.attr('class') ?? ''} ${f.attr('role') ?? ''}`);
    if (provider === 'search' || /gdpr|privacy-preferences|cookie/i.test(f.attr('class') ?? '')) return void f.remove();
    const key = formIds.get(signatureOf($, f, provider)) ?? 'unknown';
    f.replaceWith(`<div data-atria-form="${key}">[form ${key}]</div>`);
  });

  // Lazy-loaded images: promote data-src variants.
  root.find('img').each((_, el) => {
    const img = $(el);
    const src = img.attr('data-src') || img.attr('data-lazy-src') || img.attr('data-orig-src') || img.attr('src');
    if (src) img.attr('src', src);
    const srcset = img.attr('data-srcset') || img.attr('data-lazy-srcset');
    if (srcset) img.attr('srcset', srcset);
  });

  // Links styled as buttons stay buttons (the class is about to go).
  root.find('a').each((_, el) => {
    const cls = $(el).attr('class') ?? '';
    const parentCls = $(el).parent().attr('class') ?? '';
    if (/\b(button|btn|vc_btn3|elementor-button|et_pb_button|wp-block-button__link|brxe-button)\b/.test(`${cls} ${parentCls}`)) $(el).attr('data-atria-button', '');
  });

  // Strip attributes down to the semantic ones.
  root.find('*').each((_, el) => {
    if (el.type !== 'tag') return;
    const keep = KEEP_ATTRS[el.tagName] ?? [];
    for (const attr of Object.keys(el.attribs)) if (!keep.includes(attr) && attr !== 'data-atria-form' && attr !== 'data-atria-button') delete el.attribs[attr];
  });

  // Internal links and images: root-relative, so they survive the host change.
  root.find('a[href], img[src]').each((_, el) => {
    const a = $(el);
    const key = el.tagName === 'img' ? 'src' : 'href';
    const v = a.attr(key)!;
    if (/^(#|mailto:|tel:|javascript:|data:)/i.test(v)) return;
    try {
      const abs = new URL(v, pageUrl).toString();
      if (sameSite(abs, origin)) a.attr(key, pathOf(abs) + (new URL(abs).hash || ''));
    } catch {}
  });

  // Unwrap layout-only wrappers (div/span/section without semantics) and drop empties.
  for (let pass = 0; pass < 6; pass++) {
    root.find('div, span, section').each((_, el) => {
      const n = $(el);
      if (n.attr('data-atria-form') !== undefined) return;
      n.replaceWith(n.contents());
    });
  }
  root.find('p, h1, h2, h3, h4, h5, h6, li, figure, a').each((_, el) => {
    const n = $(el);
    if (!n.text().trim() && !n.find('img, iframe, video, [data-atria-form]').length) n.remove();
  });

  const out = (root.html() ?? '').replace(/\n{3,}/g, '\n\n').trim();
  return { html: out, markdown: td.turndown(out).replace(/\n{3,}/g, '\n\n').trim() };
}
