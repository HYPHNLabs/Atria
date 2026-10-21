// Popups: what they say, which form they hold, and when they appear. The
// triggers usually live in plugin settings, but most providers serialise them
// into the page (Kit data-options, Popup Maker data-popmake, Elementor
// data-elementor-settings), so the rebuild can keep the same behaviour.
import * as cheerio from 'cheerio';

export type Trigger = { type: 'delay' | 'exit-intent' | 'scroll' | 'click' | 'load' | 'unknown'; seconds?: number; percent?: number; selector?: string };
export type Popup = {
  id: string;
  provider: 'Kit' | 'Popup Maker' | 'Elementor' | 'OptinMonster' | 'unknown';
  format: string; // modal, slide-in, sticky bar…
  heading: string | null;
  text: string | null;
  formAction: string | null; // where its form posts (external providers keep working)
  triggers: Trigger[];
  showEveryDays: number | null; // frequency cap
  devices: string | null;
  embedScript: string | null; // provider's own script, if keeping it is an option
  foundOn: string[];
};

const json = (s: string | undefined) => {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
const squash = (s: string) => s.replace(/\s+/g, ' ').trim() || null;

export function extractPopups(html: string, pagePath: string): Popup[] {
  const $ = cheerio.load(html);
  const out: Popup[] = [];

  // Kit (ConvertKit): data-format modal | slide in | sticky bar; settings in data-options.
  $('form.formkit-form[data-format], form[data-sv-form][data-format]').each((_, el) => {
    const f = $(el);
    const format = (f.attr('data-format') ?? '').toLowerCase();
    if (!/modal|slide|sticky/.test(format)) return;
    const opts = json(f.attr('data-options'))?.settings ?? {};
    const key = format.includes('slide') ? 'slide_in' : format.includes('sticky') ? 'sticky_bar' : 'modal';
    const m = opts[key] ?? {};
    const triggers: Trigger[] = [];
    if (m.trigger === 'timer') triggers.push({ type: 'delay', seconds: Number(m.timer) || 0 });
    else if (m.trigger === 'exit') triggers.push({ type: 'exit-intent' });
    else if (m.trigger === 'scroll') triggers.push({ type: 'scroll', percent: Number(m.scroll_percentage) || 50 });
    else if (m.trigger) triggers.push({ type: 'unknown' });
    const uid = f.attr('data-uid');
    // Kit's embed script: the one for this form's uid, else the account's popup script.
    const script =
      (uid ? $(`script[data-uid="${uid}"]`).attr('src') : undefined) ??
      $('script[data-uid][src*="ck.page"], script[data-uid][src*="kit.com"], script[data-uid][src*="convertkit"]').first().attr('src') ??
      null;
    out.push({
      id: `kit-${f.attr('data-sv-form') ?? uid}`,
      provider: 'Kit',
      format: key.replace('_', '-'),
      heading: squash(f.find('h1, h2, h3, [data-element="header"]').first().text()),
      text: squash(f.find('[data-element="subheader"], p').first().text()),
      formAction: f.attr('action') ?? null,
      triggers,
      // Kit: -1 = every visit (0 here); N = once every N days.
      showEveryDays: m.show_once_every != null ? Math.max(0, Number(m.show_once_every)) : null,
      devices: m.devices ?? null,
      embedScript: script,
      foundOn: [pagePath],
    });
  });

  // Popup Maker: .pum with JSON in data-popmake.
  $('.pum[data-popmake], .pum-overlay[data-popmake]').each((_, el) => {
    const p = json($(el).attr('data-popmake')) ?? {};
    const triggers: Trigger[] = (p.triggers ?? []).map((t: { type: string; settings?: { delay?: number; extra_selectors?: string } }) =>
      t.type === 'auto_open'
        ? { type: 'delay', seconds: Math.round((Number(t.settings?.delay) || 0) / 1000) }
        : t.type === 'exit_intent'
          ? { type: 'exit-intent' }
          : t.type === 'click_open'
            ? { type: 'click', selector: t.settings?.extra_selectors || `.popmake-${p.id}` }
            : { type: 'unknown' },
    );
    const cookie = (p.cookies ?? [])[0]?.settings?.expires as string | undefined;
    const days = cookie ? Number(cookie.match(/(\d+)\s*day/)?.[1] ?? (cookie.match(/(\d+)\s*month/) ? Number(cookie.match(/(\d+)/)![1]) * 30 : NaN)) : NaN;
    const box = $(el).find('.pum-content').first();
    out.push({
      id: `pum-${p.id ?? out.length}`,
      provider: 'Popup Maker',
      format: p.theme_slug ?? 'modal',
      heading: squash($(el).find('.pum-title').first().text()),
      text: squash(box.text())?.slice(0, 300) ?? null,
      formAction: box.find('form').attr('action') ?? null,
      triggers,
      showEveryDays: Number.isFinite(days) ? days : null,
      devices: null,
      embedScript: null,
      foundOn: [pagePath],
    });
  });

  // Elementor Pro popups: data-elementor-type="popup" with settings JSON.
  $('[data-elementor-type="popup"]').each((_, el) => {
    const s = json($(el).attr('data-elementor-settings')) ?? {};
    const tr = s.triggers ?? {};
    const triggers: Trigger[] = [];
    if (tr.page_load === 'yes') triggers.push({ type: 'delay', seconds: Number(tr.page_load_delay) || 0 });
    if (tr.exit_intent === 'yes') triggers.push({ type: 'exit-intent' });
    if (tr.scrolling === 'yes') triggers.push({ type: 'scroll', percent: Number(tr.scrolling_offset) || 50 });
    if (tr.click === 'yes') triggers.push({ type: 'click' });
    const timing = s.timing ?? {};
    out.push({
      id: `elementor-${$(el).attr('data-elementor-id')}`,
      provider: 'Elementor',
      format: 'modal',
      heading: squash($(el).find('h1, h2, h3').first().text()),
      text: squash($(el).text())?.slice(0, 300) ?? null,
      formAction: $(el).find('form').attr('action') ?? null,
      triggers: triggers.length ? triggers : [{ type: 'unknown' }],
      showEveryDays: timing.times === 'yes' ? null : null,
      devices: timing.devices_devices ? String(timing.devices_devices) : null,
      embedScript: null,
      foundOn: [pagePath],
    });
  });

  // OptinMonster: a hosted service; only the account script is on the page.
  const om = $('script[src*="omappapi.com"], script[src*="optinmonster"]').first();
  if (om.length)
    out.push({ id: 'optinmonster', provider: 'OptinMonster', format: 'hosted', heading: null, text: null, formAction: null, triggers: [{ type: 'unknown' }], showEveryDays: null, devices: null, embedScript: om.attr('src') ?? null, foundOn: [pagePath] });

  return out;
}

/** Merge popups found on several pages (same id → one popup, many pages). */
export function mergePopups(lists: Popup[][]): Popup[] {
  const byId = new Map<string, Popup>();
  for (const p of lists.flat()) {
    const e = byId.get(p.id);
    if (!e) byId.set(p.id, { ...p });
    else for (const pg of p.foundOn) if (!e.foundOn.includes(pg)) e.foundOn.push(pg);
  }
  return [...byId.values()];
}
