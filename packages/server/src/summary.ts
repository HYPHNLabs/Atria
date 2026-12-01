// The compact result an agent or the website form gets back. Derived from the
// engine's audit; the full detail lives in the HTML report. No prices and no
// effort estimate: the hosted service only describes the site.
import { z } from 'zod';
import type { Audit } from '@atria/engine';

const FIT: Record<string, string> = {
  M1: 'Ready to migrate now (business and brochure sites)',
  M2: 'Content site: pages migrate now; CMS editing arrives later',
  M3: 'Online store: store migration arrives later',
  refer: 'Application, not a migration: needs human help',
};
const SEVERITY = { block: 0, high: 1, warn: 2, info: 3 } as const;

export const SummarySchema = z.object({
  site: z.string(),
  auditedAt: z.string(),
  wordpress: z.object({ detected: z.boolean(), version: z.string().nullable() }),
  theme: z.string().nullable(),
  themeType: z.string(),
  pageBuilders: z.array(z.string()),
  extractPlaybook: z.string(),
  content: z.record(z.string(), z.number()),
  urlsFound: z.number(),
  pagesSampled: z.number(),
  complexity: z.object({ level: z.string(), reasons: z.array(z.string()) }),
  fit: z.object({ milestone: z.string(), label: z.string() }),
  blockers: z.array(z.string()),
  features: z.array(z.object({ name: z.string(), category: z.string(), becomes: z.string(), effort: z.string() })),
  findings: z.array(z.object({ severity: z.string(), message: z.string() })),
  readiness: z.object({ needed: z.number(), decide: z.number(), ready: z.number(), optional: z.number() }),
});
export type Summary = z.infer<typeof SummarySchema>;

export const ChecklistSchema = z.object({
  items: z.array(z.object({ id: z.string(), label: z.string(), status: z.string(), why: z.string(), ask: z.string(), detected: z.string().nullable() })),
  plan: z.array(z.object({ n: z.number(), title: z.string(), applies: z.boolean(), does: z.string() })),
});
export type Checklist = z.infer<typeof ChecklistSchema>;

export function summarise(a: Audit): Summary {
  const count = (s: string) => a.readiness.filter((r) => r.status === s).length;
  return {
    site: a.origin,
    auditedAt: a.auditedAt,
    wordpress: { detected: a.tech.wordpress, version: a.tech.version },
    theme: a.tech.theme,
    themeType: a.themeType,
    pageBuilders: a.features.filter((f) => f.category === 'builder').map((f) => f.name),
    extractPlaybook: a.extractPlaybook,
    content: a.counts,
    urlsFound: a.inventory.length,
    pagesSampled: a.sample.length,
    complexity: { level: a.complexity.level, reasons: a.complexity.reasons },
    fit: { milestone: a.milestone, label: FIT[a.milestone] ?? a.milestone },
    blockers: a.findings.filter((f) => f.severity === 'block').map((f) => f.message),
    features: a.features.map((f) => ({ name: f.name, category: f.category, becomes: f.becomes, effort: f.effort })),
    findings: [...a.findings]
      .filter((f) => f.severity !== 'block')
      .sort((x, y) => SEVERITY[x.severity] - SEVERITY[y.severity])
      .slice(0, 8)
      .map((f) => ({ severity: f.severity, message: f.message })),
    readiness: { needed: count('needed'), decide: count('decide'), ready: count('ready'), optional: count('optional') },
  };
}

export function checklist(a: Audit): Checklist {
  return {
    items: a.readiness.map((r) => ({ id: r.id, label: r.label, status: r.status, why: r.why, ask: r.ask, detected: r.detected ?? null })),
    plan: a.plan.map((p) => ({ n: p.n, title: p.title, applies: p.applies, does: p.does })),
  };
}

/** A short Markdown digest for chat clients that show text, not structured data. */
export function summaryText(s: Summary, reportUrl: string): string {
  const host = new URL(s.site).host;
  const L = [
    `Migration audit for ${host} (read-only, ${s.pagesSampled} sample pages of ${s.urlsFound} URLs).`,
    '',
    `- Fit: ${s.fit.label}`,
    `- Complexity: ${s.complexity.level}${s.complexity.reasons.length ? ` (${s.complexity.reasons.join('; ')})` : ''}`,
    `- Built with: ${s.wordpress.detected ? `WordPress ${s.wordpress.version ?? ''}`.trim() : 'not WordPress'}; theme ${s.theme ?? 'unknown'} (${s.themeType}); page builders: ${s.pageBuilders.join(', ') || 'none'}`,
    `- Content: ${Object.entries(s.content).map(([t, n]) => `${t} ${n}`).join(', ') || 'none found'}`,
    `- Readiness: ${s.readiness.needed} needed, ${s.readiness.decide} decisions, ${s.readiness.ready} ready`,
  ];
  if (s.blockers.length) L.push(`- Blocking: ${s.blockers.join(' · ')}`);
  if (s.features.length) L.push('', 'Features and what they become:', ...s.features.slice(0, 12).map((f) => `- ${f.name} (${f.category}): ${f.becomes}`));
  if (s.findings.length) L.push('', 'Findings:', ...s.findings.map((f) => `- [${f.severity}] ${f.message}`));
  L.push('', `Full report: ${reportUrl}`);
  return L.join('\n');
}
