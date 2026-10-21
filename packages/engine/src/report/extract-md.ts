// Extraction report: what was pulled, how (playbook and source per page),
// what each page is made of (layout outline), and what needs a human look.
import type { Extraction } from '../manifest.ts';

export function extractMarkdown(origin: string, e: Extraction): string {
  const L: string[] = [];
  const host = new URL(origin).host;
  const scoped = e.scope.only?.length || (e.scope.limit && e.entries.length < e.scope.total);
  L.push(`# Extraction — ${host}`, '', `Extracted ${e.extractedAt.slice(0, 16).replace('T', ' ')} UTC · ${e.entries.length}${scoped ? ` of ${e.scope.total}` : ''} entries · method: ${e.method}${scoped ? ' · **scoped run (not the whole site)**' : ''}`, '');

  const byType = new Map<string, number>();
  const byPlaybook = new Map<string, number>();
  const bySource = new Map<string, number>();
  for (const x of e.entries) {
    byType.set(x.type, (byType.get(x.type) ?? 0) + 1);
    byPlaybook.set(x.playbook, (byPlaybook.get(x.playbook) ?? 0) + 1);
    bySource.set(x.source, (bySource.get(x.source) ?? 0) + 1);
  }
  const fmt = (m: Map<string, number>) => [...m].map(([k, v]) => `${k} ${v}`).join(' · ');
  L.push('## Summary', '', `| | |`, `|---|---|`);
  L.push(`| Content | ${fmt(byType)} |`, `| Playbooks used | ${fmt(byPlaybook)} |`, `| Source | ${fmt(bySource)} (rest = WordPress API, scrape = rendered page, wxr = export file) |`);
  L.push(`| Media | ${e.media.length} files |`, `| Forms | ${e.forms.map((f) => `${f.plugin} (${f.placement})`).join(', ') || 'none'} |`, `| Menus | ${Object.entries(e.menus).map(([k, v]) => `${k}: ${v.length} items`).join(' · ') || 'none found'} |`);
  L.push(`| Brand | colours ${e.brand.colors.slice(0, 5).join(' ')} · fonts ${e.brand.fonts.join(', ') || '—'} |`);
  const drafts = e.entries.filter((x) => x.status !== 'publish');
  if (drafts.length) L.push(`| Unpublished (from export) | ${drafts.length}: ${[...new Set(drafts.map((d) => d.status))].join(', ')} |`);
  L.push('');

  if (e.wxr) {
    const w = e.wxr as { byTypeStatus: Record<string, Record<string, number>>; elementor: number; shortcodes: number; blocks: number; seoMeta: number };
    L.push('## From the WordPress export', '');
    for (const [t, st] of Object.entries(w.byTypeStatus)) L.push(`- ${t}: ${Object.entries(st).map(([k, v]) => `${v} ${k}`).join(', ')}`);
    L.push(`- Elementor layouts: ${w.elementor} · builder shortcodes: ${w.shortcodes} · block markup: ${w.blocks} · SEO plugin fields: ${w.seoMeta}`, '');
  }

  L.push('## Pages and their structure', '', '| Page | Type | Playbook | Source | Sections | Words |', '|---|---|---|---|---|---|');
  for (const x of e.entries.slice(0, 200)) {
    const words = x.markdown.split(/\s+/).filter(Boolean).length;
    const roles = x.layout.map((s) => s.role);
    const sections = roles.length ? roles.slice(0, 8).join(' → ') + (roles.length > 8 ? ` … (${roles.length})` : '') : '—';
    L.push(`| \`${x.path}\` | ${x.type} | ${x.playbook} | ${x.source} | ${sections} | ${words} |`);
  }
  if (e.entries.length > 200) L.push('', `(${e.entries.length - 200} more in manifest.json)`);
  L.push('');

  const builderPages = e.entries.filter((x) => x.layout.length > 1).slice(0, 5);
  if (builderPages.length) {
    L.push('## Layout outlines (what the look step will rebuild)', '');
    for (const x of builderPages) {
      L.push(`**\`${x.path}\`**`, '');
      for (const s of x.layout) L.push(`- ${s.index + 1}. **${s.role}**${s.heading ? ` — "${s.heading.slice(0, 60)}"` : ''} · ${s.columns} col · ${s.widgets.slice(0, 5).map((w) => `${w.type}×${w.count}`).join(', ') || 'text'}${s.background ? ' · background image' : ''}`);
      L.push('');
    }
  }

  const empty = e.entries.filter((x) => !x.markdown.trim());
  L.push('## Needs a look', '');
  const notes = [...e.warnings, ...empty.map((x) => `${x.path}: no content extracted (check the page; it may be built entirely from widgets or loaded by JavaScript).`)];
  L.push(...(notes.length ? notes.map((n) => `- ${n}`) : ['- Nothing flagged.']), '');

  L.push('## Next step', '', '- **Stop here:** the content is saved in `.atria/<host>/content/` and `manifest.json`.', '- **Continue:** `/atria:seo` freezes every title, description, canonical, schema, sitemap and redirect before anything is rebuilt.');
  return L.join('\n') + '\n';
}
