// Features plan: how each interactive part of the old site works on the new
// one. Merges what the audit found, what extraction captured (forms, popups),
// the owner's readiness answers and their feature decisions. Defaults keep
// behaviour the same with the least new machinery.
import { join } from 'node:path';
import type { Audit, Extraction } from '../manifest.ts';
import { readJson, type Workspace } from '../workspace.ts';
import { externallyHosted } from '../extract/clean.ts';

export type FeatureDecisions = {
  forms?: Record<string, { destination?: string; drop?: boolean }>;
  delivery?: { service?: 'email-routing' | 'resend'; from?: string };
  turnstile?: boolean;
  popups?: Record<string, 'keep-script' | 'rebuild' | 'drop'>;
  search?: boolean;
  consent?: 'banner' | 'none';
  analytics?: { drop?: string[] };
};

type Readiness = { items?: Record<string, { status: string; answer?: string }> };

export type Tag = { kind: 'ga4' | 'gtm' | 'ua' | 'meta' | 'clarity' | 'hotjar' | 'plausible' | 'cloudflare'; id: string | null; setsCookies: boolean };
export type FeaturePlan = {
  forms: { id: string; provider: string; placement: string; foundOn: string[]; fields: number; handling: 'external' | 'worker' | 'drop'; destination: string | null; status: 'ready' | 'needs-config' | 'dropped' }[];
  delivery: { service: 'email-routing' | 'resend' | null; from: string | null; turnstile: boolean };
  popups: { id: string; provider: string; format: string; heading: string | null; triggers: Extraction['popups'][number]['triggers']; showEveryDays: number | null; embedScript: string | null; formAction: string | null; text: string | null; strategy: 'keep-script' | 'rebuild' | 'drop'; foundOn: string[] }[];
  search: { enabled: boolean; detected: boolean };
  analytics: { tags: Tag[]; consent: 'banner' | 'none' | 'undecided' };
  embeds: { name: string; becomes: string }[];
  open: string[]; // what still needs the owner
};

export function parseTags(analytics: string[]): Tag[] {
  const tags: Tag[] = [];
  for (const a of analytics) {
    const id = a.split(' ').pop() ?? null;
    if (a.startsWith('GA4')) tags.push({ kind: 'ga4', id, setsCookies: true });
    else if (a.startsWith('GTM')) tags.push({ kind: 'gtm', id, setsCookies: true });
    else if (a.startsWith('Universal Analytics')) tags.push({ kind: 'ua', id, setsCookies: true });
    else if (a === 'Meta Pixel') tags.push({ kind: 'meta', id: null, setsCookies: true });
    else if (a === 'Microsoft Clarity') tags.push({ kind: 'clarity', id: null, setsCookies: true });
    else if (a === 'Plausible') tags.push({ kind: 'plausible', id: null, setsCookies: false });
    else if (a === 'Cloudflare Web Analytics') tags.push({ kind: 'cloudflare', id: null, setsCookies: false });
  }
  return tags;
}

export async function buildFeaturePlan(audit: Audit, ex: Extraction, ws: Workspace): Promise<FeaturePlan> {
  const decisions = await readJson<FeatureDecisions>(join(ws.root, 'features-decisions.json')).catch(() => ({}) as FeatureDecisions);
  const readiness = await readJson<Readiness>(join(ws.root, 'readiness.json')).catch(() => ({}) as Readiness);
  const answer = (id: string) => readiness.items?.[id]?.answer?.trim() || null;
  const open: string[] = [];

  // ---- forms ----
  const fallbackDest = answer('form-destination');
  const forms: FeaturePlan['forms'] = ex.forms.map((f) => {
    const d = decisions.forms?.[f.id];
    if (d?.drop) return { id: f.id, provider: f.plugin, placement: f.placement, foundOn: f.foundOn, fields: f.fields.length, handling: 'drop', destination: null, status: 'dropped' };
    if (externallyHosted(f.plugin) && f.action) return { id: f.id, provider: f.plugin, placement: f.placement, foundOn: f.foundOn, fields: f.fields.length, handling: 'external', destination: f.action, status: 'ready' };
    const destination = d?.destination ?? (fallbackDest && /@/.test(fallbackDest) ? fallbackDest : null);
    if (!destination) open.push(`Where should "${f.plugin}" form submissions on ${f.foundOn[0]} go?`);
    return { id: f.id, provider: f.plugin, placement: f.placement, foundOn: f.foundOn, fields: f.fields.length, handling: 'worker', destination, status: destination ? 'ready' : 'needs-config' };
  });
  const needsWorker = forms.some((f) => f.handling === 'worker');
  const serviceAnswer = answer('email-service');
  const service = decisions.delivery?.service ?? (serviceAnswer ? (/resend/i.test(serviceAnswer) ? 'resend' : 'email-routing') : needsWorker ? 'email-routing' : null);
  const turnstile = decisions.turnstile ?? (readiness.items?.turnstile?.status === 'parked' ? false : needsWorker);
  if (needsWorker && !decisions.delivery?.service && !serviceAnswer) open.push('Send form emails with Cloudflare Email Routing (default) or Resend?');

  // ---- popups: keep the provider's script when it has one (identical behaviour), else rebuild ----
  const popups: FeaturePlan['popups'] = ex.popups.map((p) => ({
    id: p.id,
    provider: p.provider,
    format: p.format,
    heading: p.heading,
    text: p.text,
    triggers: p.triggers,
    showEveryDays: p.showEveryDays,
    embedScript: p.embedScript,
    formAction: p.formAction,
    foundOn: p.foundOn,
    strategy: decisions.popups?.[p.id] ?? (p.embedScript ? 'keep-script' : 'rebuild'),
  }));
  if (popups.length && !decisions.popups) open.push(`Popups: keep ${popups.map((p) => `${p.provider} (${p.format})`).join(', ')} as they are, rebuild, or drop?`);

  // ---- search ----
  const detected = audit.features.some((f) => f.category === 'search');
  const search = { enabled: decisions.search ?? detected, detected };

  // ---- analytics and consent ----
  const tags = parseTags(audit.tech.analytics).filter((t) => !(decisions.analytics?.drop ?? []).includes(t.kind));
  const cookieTags = tags.some((t) => t.setsCookies);
  const consentAnswer = answer('consent-decision');
  const consent = decisions.consent ?? (consentAnswer ? (/no|drop|none/i.test(consentAnswer) ? 'none' : 'banner') : cookieTags ? 'undecided' : 'none');
  if (consent === 'undecided') open.push('Trackers that set cookies remain: show a consent banner (UK/EU), or drop those trackers?');

  // ---- third-party embeds that simply carry over ----
  const embeds = audit.features.filter((f) => ['chat', 'booking', 'maps', 'embeds'].includes(f.category)).map((f) => ({ name: f.name, becomes: f.becomes }));

  return { forms, delivery: { service, from: decisions.delivery?.from ?? null, turnstile }, popups, search, analytics: { tags, consent }, embeds, open };
}
