// Readiness answers: what the owner said for each checklist item the audit
// raised. /atria:readiness writes `.atria/<host>/readiness.json`; every later
// command syncs it into the manifest, so parked items travel with the
// migration and show in every report until they are answered.
import { join } from 'node:path';
import { z } from 'zod';
import type { Manifest } from '../manifest.ts';
import { readJson, type Workspace } from '../workspace.ts';

export const ANSWER_STATUSES = ['provided', 'decided', 'parked', 'not-needed'] as const;

export const ReadinessAnswers = z.object({
  site: z.string().optional(),
  updatedAt: z.string().optional(),
  items: z
    .record(z.string(), z.object({ status: z.enum(ANSWER_STATUSES), answer: z.string().optional(), note: z.string().optional() }))
    .default({}),
});
export type ReadinessAnswers = z.infer<typeof ReadinessAnswers>;

export type Step = 'extract' | 'seo' | 'look' | 'features' | 'deploy' | 'verify' | 'launch';
export const STEPS: Step[] = ['extract', 'seo', 'look', 'features', 'deploy', 'verify', 'launch'];

// Which steps use each item. Mirrors the "needs" in the audit's plan.
const NEEDED_BY: Record<string, Step[]> = {
  'wp-access': ['extract'],
  'redirect-export': ['seo'],
  'search-console': ['seo', 'launch'],
  'media-storage': ['look'],
  'form-destination': ['features', 'deploy'],
  'email-service': ['features', 'deploy'],
  turnstile: ['features', 'deploy'],
  'popup-rules': ['features'],
  'consent-decision': ['features'],
  'comments-decision': ['features'],
  'newsletter-provider': ['features'],
  'subscriber-export': ['features'],
  'analytics-ids': ['features'],
  'provider-access': ['features'],
  github: ['deploy'],
  cloudflare: ['deploy'],
  dns: ['launch'],
};

// What happens while an item is parked, so the owner sees the cost of waiting.
const WHILE_PARKED: Record<string, string> = {
  github: 'No repository yet: /atria:deploy cannot create or push one.',
  cloudflare: 'No Cloudflare sign-in: /atria:deploy cannot publish staging.',
  dns: 'The domain cannot be switched: the launch guide stops before go-live.',
  'wp-access': 'Extraction uses public pages and REST only: drafts, private pages and exact builder data are missing.',
  'form-destination': 'Worker forms say they are not configured instead of sending.',
  'email-service': 'Cloudflare Email Routing is assumed for form email.',
  turnstile: 'Forms run without Turnstile (honeypot only).',
  'popup-rules': "Popups keep the provider's script where there is one, otherwise they are rebuilt with the detected triggers.",
  'consent-decision': '/atria:features asks again before tracking tags are set up.',
  'comments-decision': '/atria:features asks again before comments are handled.',
  'newsletter-provider': 'Detected newsletter forms are kept as they are.',
  'subscriber-export': 'Subscribers stay in WordPress; the newsletter cannot move yet.',
  'analytics-ids': 'Detected tracking tags are kept as they are.',
  'redirect-export': 'Rules held in the redirect plugin are not carried over; only redirects visible from outside are.',
  'search-console': 'Only URLs in the sitemaps are checked, and there is no click data to watch after launch.',
  'media-storage': 'Media stays in the site bundle.',
  'provider-access': 'Hosted forms carry over unchanged.',
};

/** Parked or unanswered items that stop a step from finishing (not just make it weaker). */
export function blocksStep(step: Step, id: string, audit?: Manifest['audit']): boolean {
  if (step === 'deploy') return id === 'github' || id === 'cloudflare';
  if (step === 'launch') return id === 'dns';
  // Without REST, a parked export leaves only rendered pages to read.
  if (step === 'extract') return id === 'wp-access' && audit?.tech.restApi === false;
  return false;
}

// Answers must never hold credentials. Recorded answers say where a secret
// lives (wrangler login, a git-ignored .env), never the secret itself.
const SECRET_PATTERNS = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/, // OpenAI/Anthropic-style keys
  /\bre_[A-Za-z0-9]{16,}/, // Resend
  /\b0x4[A-Za-z0-9_-]{30,}/, // Turnstile secret keys (site keys are shorter)
  /\b[a-z0-9]{4} [a-z0-9]{4} [a-z0-9]{4} [a-z0-9]{4} [a-z0-9]{4} [a-z0-9]{4}\b/i, // WordPress application passwords
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(password|passwd|secret|token|api[_ -]?key)\s*[:=]\s*\S{6,}/i,
  /(?<![A-Za-z0-9/._@-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9/._@-])/, // long opaque strings
];
export const looksSecret = (s: string | undefined) => Boolean(s && SECRET_PATTERNS.some((re) => re.test(s)));

export type ReadinessRow = {
  id: string;
  label: string;
  auditStatus: string; // ready | needed | decide | optional (from the audit)
  status: 'provided' | 'decided' | 'parked' | 'not-needed' | 'ready' | 'optional' | 'open';
  answer: string | null;
  note: string | null;
  neededBy: Step[];
};

export type ReadinessSync = { walked: boolean; rows: ReadinessRow[]; warnings: string[]; secrets: string[]; unknown: string[] };

export async function loadReadiness(ws: Workspace): Promise<{ answers: ReadinessAnswers | null; error: string | null }> {
  let raw: unknown;
  try {
    raw = await readJson(join(ws.root, 'readiness.json'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { answers: null, error: null };
    return { answers: null, error: `readiness.json is not valid JSON: ${(err as Error).message}` };
  }
  const parsed = ReadinessAnswers.safeParse(raw);
  if (!parsed.success) return { answers: null, error: `readiness.json does not match the expected shape: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}` };
  return { answers: parsed.data, error: null };
}

/** Merge the audit's checklist with the owner's answers into the manifest (readiness + parked). */
export async function syncReadiness(ws: Workspace, manifest: Manifest): Promise<ReadinessSync | null> {
  const audit = manifest.audit;
  if (!audit) return null;
  const { answers, error } = await loadReadiness(ws);
  const warnings = error ? [error] : [];
  const secrets: string[] = [];
  const items = answers?.items ?? {};
  const known = new Set(audit.readiness.map((r) => r.id));
  const unknown = Object.keys(items).filter((id) => !known.has(id));
  if (unknown.length) warnings.push(`readiness.json has answers for items the audit did not raise: ${unknown.join(', ')} (kept as notes).`);

  const clean = (id: string, s: string | undefined) => {
    if (!looksSecret(s)) return s?.trim() || null;
    secrets.push(id);
    return '[removed: looked like a password, key or token]';
  };
  const rows: ReadinessRow[] = [...audit.readiness, ...unknown.map((id) => ({ id, label: id, status: 'needed', why: '', ask: '' }))].map((r) => {
    const a = items[r.id];
    const status: ReadinessRow['status'] = a ? a.status : r.status === 'ready' ? 'ready' : r.status === 'optional' ? 'optional' : 'open';
    return { id: r.id, label: r.label, auditStatus: r.status, status, answer: clean(r.id, a?.answer), note: clean(r.id, a?.note), neededBy: NEEDED_BY[r.id] ?? [] };
  });
  if (secrets.length) warnings.push(`Answers for ${[...new Set(secrets)].join(', ')} looked like a password, key or token and were not recorded. Remove them from readiness.json and rotate that secret.`);

  manifest.readiness = { updatedAt: answers?.updatedAt ?? null, walked: Boolean(answers), items: rows.map(({ neededBy: _n, ...r }) => r) };
  manifest.parked = rows
    .filter((r) => r.status === 'parked')
    .map((r) => ({ id: r.id, item: r.label, default: WHILE_PARKED[r.id] ?? 'Shown in every later step until it is answered.', note: r.note ?? undefined, neededBy: r.neededBy }));
  return { walked: Boolean(answers), rows, warnings, secrets: [...new Set(secrets)], unknown };
}

const stepName = (s: string) => `/atria:${s}`;

/** The "Parked for later" section every later report ends with. */
export function parkedMarkdown(manifest: Manifest, step: Step, site = new URL(manifest.origin).host): string {
  const audit = manifest.audit;
  if (!audit) return '';
  const r = manifest.readiness;
  const L: string[] = ['## Parked for later', ''];
  if (!r?.walked) {
    const open = audit.readiness.filter((x) => x.status === 'needed' || x.status === 'decide');
    if (!open.length) return '';
    const blocking = open.filter((x) => blocksStep(step, x.id, audit));
    L.push(`The readiness checklist has not been walked yet: ${open.length} item${open.length === 1 ? '' : 's'} needed or to decide (${open.map((x) => x.label).join(', ')}). Run \`/atria:readiness ${site}\`.`, '');
    if (blocking.length) L.push(`⛔ **This step needs:** ${blocking.map((x) => x.label).join(', ')}.`, '');
    return L.join('\n') + '\n';
  }
  const parked = manifest.parked;
  const open = r.items.filter((x) => x.status === 'open');
  if (!parked.length && !open.length) return '';
  if (parked.length) {
    L.push('| | Item | Until it is provided | Needed by |', '|---|---|---|---|');
    for (const p of parked) {
      const id = p.id ?? p.item;
      const mark = blocksStep(step, id, audit) ? '⛔' : (p.neededBy ?? []).includes(step) ? '⚠️' : '·';
      L.push(`| ${mark} | **${p.item}**${p.note ? `<br><sub>${p.note}</sub>` : ''} | ${p.default} | ${(p.neededBy ?? []).map(stepName).join(', ') || '—'} |`);
    }
    L.push('');
  }
  if (open.length) L.push(`Not answered yet: ${open.map((x) => x.label).join(', ')}. Run \`/atria:readiness ${site}\` to answer or park them.`, '');
  const blocking = [...parked.map((p) => ({ id: p.id ?? p.item, label: p.item })), ...open.map((x) => ({ id: x.id, label: x.label }))].filter((x) => blocksStep(step, x.id, audit));
  if (blocking.length) L.push(`⛔ **This step cannot finish until you provide:** ${blocking.map((x) => x.label).join(', ')}.`, '');
  else if (parked.some((p) => (p.neededBy ?? []).includes(step))) L.push('⚠️ marks parked items this step uses: it runs with the fallback shown.', '');
  return L.join('\n') + '\n';
}

/** Parked items that block a step, for console output. */
export function blockingFor(manifest: Manifest, step: Step): string[] {
  const audit = manifest.audit;
  if (!audit) return [];
  const r = manifest.readiness;
  const pending = r?.walked ? r.items.filter((x) => x.status === 'parked' || x.status === 'open') : audit.readiness.filter((x) => x.status === 'needed' || x.status === 'decide');
  return pending.filter((x) => blocksStep(step, x.id, audit)).map((x) => x.label);
}

/** Full summary for `atria readiness`: provided/decided, parked, still blocking, unanswered. */
export function readinessMarkdown(manifest: Manifest, sync: ReadinessSync): string {
  const site = new URL(manifest.origin).host;
  const L: string[] = [`# Readiness — ${site}`, ''];
  if (!sync.walked) L.push(`No answers recorded yet. Run \`/atria:readiness ${site}\` to walk the checklist.`, '');
  const by = (...s: ReadinessRow['status'][]) => sync.rows.filter((x) => s.includes(x.status));
  const line = (x: ReadinessRow) => `- **${x.label}**${x.answer ? `: ${x.answer}` : ''}${x.note ? ` _(${x.note})_` : ''}`;
  const done = by('provided', 'decided', 'not-needed');
  L.push('## Provided or decided', '', ...(done.length ? done.map(line) : ['- Nothing yet.']), '');
  const parked = manifest.parked;
  L.push('## Parked', '', ...(parked.length ? parked.map((p) => `- **${p.item}**: ${p.default}${p.note ? ` _(${p.note})_` : ''}${p.neededBy?.length ? ` Needed by ${p.neededBy.map(stepName).join(', ')}.` : ''}`) : ['- Nothing parked.']), '');
  const blocking = STEPS.flatMap((s) => blockingFor(manifest, s).map((label) => `- **${label}** blocks ${stepName(s)}`));
  L.push('## Still blocking', '', ...(blocking.length ? blocking : ['- Nothing blocks the next steps.']), '');
  const open = by('open');
  if (open.length) L.push('## Not answered yet', '', ...open.map((x) => `- **${x.label}**`), '');
  const ready = by('ready', 'optional');
  if (ready.length) L.push('## Already in place or optional', '', ...ready.map((x) => `- ${x.label} (${x.status})`), '');
  if (sync.warnings.length) L.push('## Warnings', '', ...sync.warnings.map((w) => `- ${w}`), '');
  L.push('## Next step', '', `- **Continue:** \`/atria:extract ${site}\` pulls the content. Parked items show in every later report until answered.`);
  return L.join('\n') + '\n';
}
