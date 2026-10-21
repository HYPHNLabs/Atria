// The audit report as Markdown: what a person reads in chat (Claude Code,
// Codex, ChatGPT) and what the migration skills read to decide each step.
import type { Audit } from '../manifest.ts';

const STATUS: Record<string, string> = { ready: '✅ ready', needed: '⬜ needed', decide: '❓ your decision', optional: '➖ optional' };
const EFFORT: Record<string, string> = { none: '—', S: 'small', M: 'medium', L: 'large', XL: 'out of scope' };
const FIT: Record<string, string> = {
  M1: 'Ready to migrate now (business & brochure sites)',
  M2: 'Content site: pages migrate now; full publishing (EmDash CMS) arrives in M2',
  M3: 'Online store: store migration arrives in M3 (waitlisted)',
  refer: 'Application, not a migration: human-assisted only',
};

export function auditMarkdown(a: Audit): string {
  const host = a.host as Record<string, any>;
  const seo = a.seo as Record<string, any>;
  const L: string[] = [];
  const host_ = new URL(a.origin).host;
  L.push(`# Migration audit — ${host_}`, '', `Audited ${a.auditedAt.slice(0, 16).replace('T', ' ')} UTC · read ${a.sample.length} sample pages of ${a.inventory.length} URLs (read-only).`, '');

  L.push('## Summary', '');
  L.push(`| | |`, `|---|---|`);
  L.push(`| Fit | **${FIT[a.milestone]}** |`);
  L.push(`| Complexity | **${a.complexity.level}** ${a.complexity.reasons.length ? `(${a.complexity.reasons.join('; ')})` : ''} |`);
  L.push(`| Built with | ${a.tech.wordpress ? `WordPress ${a.tech.version ?? ''}` : 'Not WordPress'}, theme \`${a.tech.theme ?? '?'}\` (${a.themeType}), extraction playbook: **${a.extractPlaybook}** |`);
  L.push(`| Hosting / DNS | ${host.hosting ?? host.server ?? 'unknown'} · DNS at ${host.dnsProvider ?? 'unknown'}${host.onCloudflare ? ' (already on Cloudflare)' : ''} |`);
  L.push(`| Estimate | ${a.estimate.priceHigh ? `$${a.estimate.priceLow.toLocaleString()}–${a.estimate.priceHigh.toLocaleString()}, ` : ''}${a.estimate.hoursLow}–${a.estimate.hoursHigh} h (${a.estimate.tier}) |`);
  const blockers = a.findings.filter((f) => f.severity === 'block');
  if (blockers.length) L.push('', `**Blocking:** ${blockers.map((b) => b.message).join(' · ')}`);
  L.push('');

  L.push('## What is there', '');
  L.push('**Content**', '', '| Type | Count |', '|---|---|');
  for (const [t, n] of Object.entries(a.counts).sort((x, y) => y[1] - x[1])) L.push(`| ${t} | ${n} |`);
  L.push('', `Sitemaps: ${a.sitemaps.map((s) => `\`${s}\``).join(', ') || 'none found'}`, '');

  L.push('**Features found and what they become**', '', '| Feature | Category | Becomes on Astro + Cloudflare | Effort | Skill |', '|---|---|---|---|---|');
  for (const f of [...a.features].sort((x, y) => x.category.localeCompare(y.category))) {
    L.push(`| ${f.blocker ? '⛔ ' : ''}${f.name} | ${f.category} | ${f.becomes} | ${EFFORT[f.effort] ?? f.effort} | \`${f.skill}\` |`);
  }
  L.push('');
  L.push('**Builder per sampled page**', '', '| Page | Type | Built with |', '|---|---|---|');
  for (const s of a.sample) L.push(`| \`${s.path}\` | ${s.type} | ${s.builders.join(', ') || (a.themeType === 'block' ? 'block theme' : 'theme template')} |`);
  L.push('');

  L.push('## What is missing or at risk', '');
  const risks = [
    ...a.findings.filter((f) => f.severity !== 'block').map((f) => `- **${f.area}:** ${f.message}`),
    `- **URL behaviour:** https redirect ${host.httpsRedirect === true ? 'on' : host.httpsRedirect === false ? '**off**' : 'unknown'}; ${host.wwwBehaviour}; trailing slash: ${host.trailingSlash}; unknown URLs return ${host.notFound?.status}${host.notFound?.soft404 ? ' (**soft 404**)' : ''}.`,
  ];
  L.push(...risks, '');
  if (seo.issues?.length) {
    L.push(`**SEO on the sampled pages** (${seo.pagesChecked} checked · image alt coverage ${seo.imageAltCoverage}% · schema: ${(seo.schemaTypes ?? []).join(', ') || 'none'})`, '');
    const grouped = new Map<string, string[]>();
    for (const i of seo.issues) grouped.set(i.issue, [...(grouped.get(i.issue) ?? []), i.page]);
    for (const [issue, pages] of grouped) L.push(`- ${issue}: ${pages.map((p) => `\`${p}\``).join(', ')}`);
    L.push('');
  }
  L.push(`**Weight today:** ~${seo.avgHtmlKb} KB HTML, ${seo.avgScripts} scripts and ${seo.avgStylesheets} stylesheets per page on average. A static Astro build typically ships a fraction of this.`, '');

  L.push('## Readiness: what you need before migrating', '', '| | Item | Why | What we need from you |', '|---|---|---|---|');
  for (const r of a.readiness) L.push(`| ${STATUS[r.status] ?? r.status} | **${r.label}**${r.detected ? `<br><sub>found: ${r.detected}</sub>` : ''} | ${r.why} | ${r.ask} |`);
  L.push('');

  L.push('## What the migration looks like', '');
  for (const s of a.plan) {
    if (!s.applies) continue;
    L.push(`${s.n}. **${s.title}** — \`${s.skill}\` (${EFFORT[s.effort] ?? s.effort})  `, `   ${s.does}${s.needs.length ? `  \n   Needs: ${s.needs.join(', ')}` : ''}${s.choice ? `  \n   You choose: ${s.choice.join(' **or** ')}` : ''}`);
  }
  L.push('');

  L.push('## Next step', '');
  L.push('- **Stop here:** keep this report. Nothing on your site has changed.');
  L.push(`- **Continue:** run the steps one at a time with the Atria skills in Claude Code or Codex. Start with \`/atria:readiness ${host_}\`, which walks through the checklist above; each later step asks before it runs.`);
  return L.join('\n') + '\n';
}
