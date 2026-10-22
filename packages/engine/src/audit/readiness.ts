// The readiness checklist: everything the owner must have in hand before a
// migration can run, derived from what the audit found. And the plan: the
// ordered skills that will run if the owner chooses to continue.
import type { Detected } from './features.ts';
import type { HostInfo } from './host.ts';

export type ReadinessStatus = 'ready' | 'needed' | 'decide' | 'optional';
export type ReadinessItem = { id: string; label: string; status: ReadinessStatus; why: string; ask: string; detected?: string };

export type PlanStep = { n: number; skill: string; title: string; applies: boolean; does: string; needs: string[]; effort: string; choice?: string[] };

const names = (ds: Detected[], cat: string) => ds.filter((d) => d.category === cat).map((d) => d.name);

export function readiness(features: Detected[], host: HostInfo, restApi: boolean, counts: Record<string, number>, analytics: string[]): ReadinessItem[] {
  const needs = new Set(features.flatMap((f) => f.needs));
  const has = (id: string) => needs.has(id);
  const forms = names(features, 'forms').filter((n) => !/HubSpot/.test(n));
  const builders = names(features, 'builder').filter((n) => !/Gutenberg/.test(n));
  const items: ReadinessItem[] = [
    { id: 'github', label: 'GitHub repository', status: 'needed', why: 'The new site is code you own; it lives in your repository.', ask: 'A GitHub account, signed in with `gh auth login`. The private repository is created during deploy, with your approval.' },
    {
      id: 'cloudflare',
      label: 'Cloudflare account',
      status: host.onCloudflare ? 'ready' : 'needed',
      why: 'The site is hosted on Cloudflare (Workers static assets); forms run as a Cloudflare Worker.',
      ask: host.onCloudflare ? 'Your domain is already on Cloudflare. Confirm which account; you sign in with `npx wrangler login` when deploying.' : 'A free Cloudflare account; you sign in with `npx wrangler login` when deploying.',
      detected: host.onCloudflare ? 'Domain already uses Cloudflare' : undefined,
    },
    {
      id: 'dns',
      label: 'Domain / DNS access',
      status: 'needed',
      why: 'Cut-over points the domain at the new site. Nothing changes until you approve it.',
      ask: host.onCloudflare ? 'DNS is on Cloudflare: access to the zone is enough.' : `DNS is at ${host.dnsProvider ?? 'an unknown provider'}: move the nameservers to Cloudflare (recommended) or give access to change records.`,
      detected: `${host.dnsProvider ?? 'unknown'} (${host.nameservers.join(', ') || 'no NS found'})`,
    },
    {
      id: 'wp-access',
      label: 'WordPress admin access or WXR export',
      status: !restApi || builders.length ? 'needed' : 'optional',
      why: !restApi ? 'The REST API is closed, so content can only be read from rendered pages without it.' : builders.length ? `Pages are built with ${builders.join(', ')}; an export or an application password gives exact layouts, drafts and private content.` : 'Public content is readable via the REST API; admin access adds drafts, menus and settings.',
      ask: 'Either an application password for an admin user, or Tools → Export → All content (WXR file).',
    },
  ];
  if (forms.length && has('form-destination'))
    items.push({ id: 'form-destination', label: 'Where form submissions go', status: 'needed', why: `${forms.join(', ')} sends email from WordPress. On the new site a Worker sends it.`, ask: 'Which email address should receive each form?', detected: forms.join(', ') });
  if (has('email-service'))
    items.push({ id: 'email-service', label: 'Email sending service', status: 'needed', why: 'The Worker needs a sender: Cloudflare Email Routing (free, to your own verified address) or Resend.', ask: 'Use Cloudflare Email Routing (default) or provide a Resend API key.' });
  if (has('turnstile'))
    items.push({ id: 'turnstile', label: 'Spam protection (Turnstile)', status: 'needed', why: 'Replaces the WordPress anti-spam plugin on forms.', ask: 'Create a Turnstile widget in Cloudflare during deploy. The site key is public; the secret stays with you.' });
  if (has('newsletter-provider'))
    items.push({ id: 'newsletter-provider', label: 'Newsletter provider account', status: 'ready', why: `${names(features, 'newsletter').join(', ')} forms post straight to the provider, so they keep working.`, ask: 'Confirm the form IDs are still active; no API key needed for embeds.', detected: names(features, 'newsletter').join(', ') });
  if (has('subscriber-export'))
    items.push({ id: 'subscriber-export', label: 'Subscriber export', status: 'needed', why: 'MailPoet stores subscribers inside WordPress; they must move to an external provider.', ask: 'Export subscribers (CSV) and choose a provider (Kit, Mailchimp, beehiiv…).' });
  if (has('popup-rules'))
    items.push({ id: 'popup-rules', label: 'Popup behaviour', status: 'decide', why: `${names(features, 'popups').join(', ')} detected. Triggers (delay, exit intent, scroll) live in plugin settings, not the page.`, ask: 'Keep, rebuild or drop each popup? If keep: what triggers it and on which pages?', detected: names(features, 'popups').join(', ') });
  if (analytics.length || has('analytics-ids'))
    items.push({ id: 'analytics-ids', label: 'Analytics and tracking', status: 'ready', why: 'Tags are carried across so reporting continues without a gap.', ask: 'Confirm which tags to keep.', detected: analytics.join(', ') || names(features, 'tracking').join(', ') });
  if (has('consent-decision') || features.some((f) => f.category === 'tracking' && f.effort === 'none' && f.id !== 'cf-analytics'))
    items.push({ id: 'consent-decision', label: 'Cookie consent', status: 'decide', why: 'Trackers that set cookies need consent in the UK/EU. Without them, no banner is needed.', ask: 'Keep a consent banner, or drop cookie-setting trackers and the banner with them?' });
  if (has('comments-decision'))
    items.push({ id: 'comments-decision', label: 'Comments', status: 'decide', why: 'WordPress comments need a server. Existing comments can be kept as static text.', ask: 'Keep existing comments as text, add Giscus for new ones, or switch comments off?' });
  if (has('redirect-export'))
    items.push({ id: 'redirect-export', label: 'Redirect list', status: 'needed', why: 'A redirect plugin holds rules that are not visible from outside.', ask: 'Export the redirect rules (Redirection → Import/Export → CSV).' });
  if (has('provider-access'))
    items.push({ id: 'provider-access', label: 'Form provider access', status: 'optional', why: 'Hosted forms keep working as embeds.', ask: 'Only needed if form fields will change.' });
  items.push({ id: 'search-console', label: 'Google Search Console access', status: 'optional', why: 'Every URL Google knows gets checked, not just the sitemap; and you watch clicks for 30 days after launch.', ask: 'Export Indexing → Pages (CSV) for the SEO step, and keep access for after launch.' });
  if ((counts.media ?? 0) > 2000)
    items.push({ id: 'media-storage', label: 'Media storage', status: 'decide', why: `${counts.media} media files. Above ~20k files, assets move to R2 instead of the site bundle.`, ask: 'Approve R2 storage if the library is very large.' });
  return items;
}

export function plan(features: Detected[], readinessItems: ReadinessItem[], extractPlaybook: string, milestone: string): PlanStep[] {
  const by = (cat: string[]) => features.filter((f) => cat.includes(f.category));
  const featureWork = by(['forms', 'newsletter', 'popups', 'search', 'comments', 'consent', 'chat', 'booking', 'maps']).filter((f) => f.effort !== 'none');
  const lookWork = by(['sliders', 'galleries', 'animation', 'fonts', 'social']);
  const steps: Omit<PlanStep, 'n'>[] = [
    { skill: '/atria:readiness', title: 'Collect what is needed', applies: true, does: 'Walks through the checklist; anything not available yet is parked and shown in every later report.', needs: readinessItems.filter((r) => r.status === 'needed' || r.status === 'decide').map((r) => r.id), effort: 'S' },
    { skill: '/atria:extract', title: 'Pull the content', applies: true, does: `Extracts pages, entries, media, menus and forms using the ${extractPlaybook} playbook into a migration manifest.`, needs: ['wp-access'], effort: 'S' },
    { skill: '/atria:seo', title: 'Freeze and preserve SEO', applies: true, does: 'Records every title, description, canonical, schema, sitemap and redirect before anything changes, and reproduces them on the new site.', needs: [], effort: 'S' },
    { skill: '/atria:look', title: 'Rebuild the look and feel', applies: true, does: lookWork.length ? `Rebuilds templates and ${lookWork.map((l) => l.name).join(', ')}.` : 'Rebuilds templates as Astro components.', needs: [], effort: 'M', choice: ['Keep the current design (faithful)', 'Modernise on a clean design system (refresh)'] },
    { skill: '/atria:features', title: 'Rebuild features', applies: featureWork.length > 0, does: featureWork.length ? featureWork.map((f) => `${f.name} → ${f.becomes}`).join('; ') : 'No interactive features to rebuild.', needs: [...new Set(featureWork.flatMap((f) => f.needs))], effort: featureWork.some((f) => f.effort === 'M' || f.effort === 'L') ? 'M' : 'S' },
    { skill: '/atria:deploy', title: 'Repository and staging deploy', applies: true, does: 'Creates the repository, deploys to a Cloudflare staging URL. Production DNS is untouched.', needs: ['github', 'cloudflare'], effort: 'S' },
    { skill: '/atria:verify', title: 'Verify against the original', applies: true, does: 'Compares every URL old vs new (SEO fields, redirects, links, images, forms, screenshots) and scores the migration.', needs: [], effort: 'S' },
    { skill: '/atria:launch', title: 'Go live', applies: true, does: 'A step-by-step guide written for your site: connect the repository to Cloudflare, point your domain at it, submit sitemaps to Google, then a 30-day watch list. You make each change.', needs: ['dns', 'search-console'], effort: 'S' },
  ];
  if (milestone !== 'M1') steps.splice(2, 0, { skill: milestone === 'M3' ? '/atria:commerce' : '/atria:content', title: milestone === 'M3' ? 'Store migration (M3, not yet available)' : 'Content site set-up (EmDash CMS, M2)', applies: milestone !== 'refer', does: milestone === 'M3' ? 'Waitlisted: products, checkout and orders move in M3.' : 'Posts and custom types become an editable CMS (EmDash) instead of static files.', needs: [], effort: 'L' });
  return steps.map((s, i) => ({ ...s, n: i + 1 }));
}
