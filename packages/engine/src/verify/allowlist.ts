// Approved differences. A migration changes some things on purpose (a
// rewritten title, a dropped attachment page); each such change is approved
// by a rule with a reason, so the report shows every difference and why it
// is acceptable. Pattern from the CHWEB parity gate.
//
// { "rules": [ { "id": "...", "path": "/blog/*", "kind": "title", "key": "*", "new": "exact value", "reason": "..." } ] }
// path/kind/key accept a string or list; * matches any run of characters.
// "new" (optional) approves only that exact new value.
import { readFile } from 'node:fs/promises';

export type Rule = { id: string; path?: string | string[]; kind?: string | string[]; key?: string | string[]; new?: unknown; reason: string };
export type Diff = { path: string; kind: string; key: string; old: unknown; new: unknown; severity: 'block' | 'warn' };

const glob = (p: string) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`, 's');
const match = (pattern: string | string[] | undefined, value: string) => pattern === undefined || ([] as string[]).concat(pattern).some((p) => glob(p).test(value));

export async function loadAllowlist(file?: string): Promise<Rule[]> {
  if (!file) return [];
  const { rules } = JSON.parse(await readFile(file, 'utf8')) as { rules: Rule[] };
  for (const r of rules) if (!r.id || !r.reason) throw new Error(`Allowlist rule needs an id and a reason: ${JSON.stringify(r)}`);
  return rules;
}

// Differences that would hide the site from Google or mislead it are never
// approvable, whatever a rule says: they must be fixed.
export const NEVER_APPROVED = new Set(['robots-txt', 'canonical-host', 'soft-404', 'staging-indexable']);

export function approvedBy(d: Diff, rules: Rule[]): Rule | undefined {
  if (NEVER_APPROVED.has(d.kind)) return undefined;
  return rules.find(
    (r) => match(r.path, d.path) && match(r.kind, d.kind) && match(r.key, d.key) && (!('new' in r) || JSON.stringify(r.new) === JSON.stringify(d.new)),
  );
}
