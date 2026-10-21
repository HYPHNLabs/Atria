// Features report: each interactive feature, how it works on the new site,
// and what is still needed from the owner.
import type { FeaturePlan } from '../features/plan.ts';

const ST: Record<string, string> = { ready: '✅ ready', 'needs-config': '⬜ needs input', dropped: '➖ dropped' };
const trig = (t: FeaturePlan['popups'][number]['triggers'][number]) =>
  t.type === 'delay' ? `after ${t.seconds ?? 0}s` : t.type === 'scroll' ? `at ${t.percent ?? 50}% scroll` : t.type === 'exit-intent' ? 'on exit intent' : t.type === 'click' ? `on click${t.selector ? ` (${t.selector})` : ''}` : 'unknown trigger';

export function featuresMarkdown(host: string, p: FeaturePlan): string {
  const L: string[] = [`# Features — ${host}`, ''];
  L.push('## Forms', '');
  if (!p.forms.length) L.push('No forms found.', '');
  else {
    L.push('| Form | Where | Fields | Works by | Status |', '|---|---|---|---|---|');
    for (const f of p.forms)
      L.push(`| ${f.provider} | ${f.placement === 'site' ? 'every page' : f.foundOn.slice(0, 3).map((x) => `\`${x}\``).join(', ')} | ${f.fields} | ${f.handling === 'external' ? `posting to ${f.provider} (unchanged)` : f.handling === 'worker' ? `site Worker → email to ${f.destination ?? '?'}` : '—'} | ${ST[f.status]} |`);
    L.push('');
    if (p.forms.some((f) => f.handling === 'worker'))
      L.push(`Delivery: **${p.delivery.service === 'resend' ? 'Resend' : p.delivery.service === 'email-routing' ? 'Cloudflare Email Routing' : 'not chosen'}** · spam protection: **${p.delivery.turnstile ? 'Cloudflare Turnstile' : 'off'}**. Until delivery is configured the form says so honestly instead of pretending to send.`, '');
  }
  L.push('## Popups', '');
  if (!p.popups.length) L.push('No popups found.', '');
  else {
    L.push('| Popup | Shows | How often | On the new site |', '|---|---|---|---|');
    for (const x of p.popups)
      L.push(`| ${x.provider} ${x.format}${x.heading ? ` — "${x.heading.slice(0, 50)}"` : ''} | ${x.triggers.map(trig).join(', ') || '—'} | ${x.showEveryDays === 0 ? 'every visit' : x.showEveryDays ? `once every ${x.showEveryDays} days` : '—'} | ${x.strategy === 'keep-script' ? `provider's script kept (identical behaviour)` : x.strategy === 'rebuild' ? 'rebuilt as a lightweight dialog with the same triggers' : 'dropped'} |`);
    L.push('');
  }
  L.push('## Search', '', p.search.enabled ? `Static search (Pagefind) at \`/search/\`; old \`?s=\` links redirect there.${p.search.detected ? '' : ' (Added: the old site had none.)'}` : 'No site search.', '');
  L.push('## Analytics and consent', '');
  L.push(p.analytics.tags.length ? p.analytics.tags.map((t) => `- ${t.kind.toUpperCase()}${t.id ? ` \`${t.id}\`` : ''}${t.setsCookies ? ' (sets cookies)' : ''}`).join('\n') : '- No tracking tags.');
  L.push('', `Consent banner: **${p.analytics.consent}**${p.analytics.consent === 'banner' ? ' — tags load only after consent (Google Consent Mode defaults to denied).' : ''}`, '');
  if (p.embeds.length) L.push('## Embeds carried over', '', ...p.embeds.map((e) => `- ${e.name}: ${e.becomes}`), '');
  L.push('## Still needed from you', '', ...(p.open.length ? p.open.map((o) => `- ${o}`) : ['- Nothing. All features are configured.']), '');
  L.push('## Next step', '', '- **Continue:** `/atria:deploy` creates the repository and a staging site on Cloudflare.');
  return L.join('\n') + '\n';
}
