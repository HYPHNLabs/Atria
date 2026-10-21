// Preserve-or-fix decisions. "Preserve" needs nothing: the new site copies the
// frozen value and verification expects it. "Fix" means the new site will
// differ on purpose, so each fix becomes an allowlist rule (with the owner's
// reason) that verification honours instead of flagging.
import { readFile } from 'node:fs/promises';
import type { Rule } from '../verify/allowlist.ts';
import { writeJson } from '../workspace.ts';
import type { SeoPlan } from './plan.ts';

/** Which verifier difference kinds each fixable issue produces. */
export const ISSUE_KINDS: Record<string, string[]> = {
  'duplicate-titles': ['title', 'og'],
  'long-title': ['title', 'og'],
  'duplicate-descriptions': ['description', 'og'],
  'missing-description': ['description'],
  'missing-canonical': ['canonical'],
  'canonical-elsewhere': ['canonical'],
  noindex: ['robots', 'x-robots-tag'],
  'multiple-h1': ['h1', 'heading-missing'],
  'missing-h1': ['h1'],
  'missing-og-image': ['og'],
  'image-alt': ['alt-missing'],
  'broken-links': ['link-missing'],
  'redirect-chains': ['redirect-hops', 'redirect-status'],
};

export type Decision = { choice: 'preserve' | 'fix'; reason?: string; paths?: string[] };
export type Decisions = { decidedAt: string; issues: Record<string, Decision> };

export function rulesFor(plan: SeoPlan, decisions: Decisions): Rule[] {
  const rules: Rule[] = [];
  for (const [id, d] of Object.entries(decisions.issues)) {
    if (d.choice !== 'fix') continue;
    const issue = plan.issues.find((i) => i.id === id);
    const kinds = ISSUE_KINDS[id];
    if (!issue || !kinds) continue;
    rules.push({ id: `seo-fix-${id}`, path: d.paths?.length ? d.paths : issue.paths, kind: kinds, reason: d.reason?.trim() || `SEO fix chosen during migration: ${issue.title}` });
  }
  return rules;
}

/** Merge SEO-fix rules into the site's allowlist, replacing earlier SEO rules. */
export async function writeAllowlist(file: string, rules: Rule[]) {
  let existing: Rule[] = [];
  try {
    existing = (JSON.parse(await readFile(file, 'utf8')) as { rules: Rule[] }).rules ?? [];
  } catch {
    /* new file */
  }
  const kept = existing.filter((r) => !r.id.startsWith('seo-fix-'));
  await writeJson(file, { rules: [...kept, ...rules] });
  return kept.length + rules.length;
}
