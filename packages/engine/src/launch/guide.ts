// Launch guide: the owner's own step-by-step for putting the new site live.
// Atria does not change DNS or connect accounts; it writes the exact clicks
// and field values for this site (Worker name, repo, secrets, sitemaps,
// whether the domain is already on Cloudflare, www handling).
import { join } from 'node:path';
import type { Manifest } from '../manifest.ts';
import { readJson, type Workspace } from '../workspace.ts';
import { readDeploySettings } from '../deploy/index.ts';
import type { FeaturePlan } from '../features/plan.ts';

type Host = { domain?: string; onCloudflare?: boolean; dnsProvider?: string; wwwBehaviour?: string; hosting?: string };
type VerifySummary = { score: number; pass: boolean; failures: number; candidate: string; staging: boolean; verifiedAt: string };

export async function launchGuide(ws: Workspace, manifest: Manifest): Promise<string> {
  const host = (manifest.audit?.host ?? {}) as Host;
  const origin = new URL(manifest.origin);
  const domain = origin.hostname;
  const www = domain.startsWith('www.');
  const other = www ? domain.slice(4) : `www.${domain}`;
  const deploy = await readDeploySettings(ws);
  const plan = await readJson<FeaturePlan>(join(ws.root, 'features.json')).catch(() => null);
  const verify = await readJson<VerifySummary>(join(ws.root, 'verify.json')).catch(() => null);
  const wrangler = await readJson<{ name: string }>(join(ws.root, 'site', 'wrangler.jsonc')).catch(() => null);
  const site = await readJson<{ sitemaps: Record<string, unknown> }>(join(ws.baselineDir, 'site.json')).catch(() => null);
  const worker = wrangler?.name ?? '(run atria build first)';
  const repo = deploy.repo ?? '<your-repo>';
  const workerForms = plan?.forms.some((f) => f.handling === 'worker' && f.destination);
  const secrets = [
    ...(plan?.delivery.turnstile && workerForms ? [['TURNSTILE_SECRET_KEY', 'Turnstile → your widget → Secret key']] : []),
    ...(plan?.delivery.service === 'resend' && workerForms ? [['RESEND_API_KEY', 'Resend → API Keys']] : []),
  ];
  const sitemaps = Object.keys(site?.sitemaps ?? {}).length ? Object.keys(site!.sitemaps) : ['sitemap.xml'];
  const onCf = host.onCloudflare === true;

  const L: string[] = [`# Launch guide — ${domain}`, ''];
  L.push(
    `Put the new site live on **${domain}**. You do every step yourself in Cloudflare and Google; nothing here changes on its own. Until step 4, visitors still see the WordPress site.`,
    '',
  );

  // ---- before you start ----
  L.push('## Before you start', '');
  const verified = verify && verify.pass && verify.score >= 95;
  L.push(
    `- [${verified ? 'x' : ' '}] **Verification passed.** ${verify ? `Last run: ${verify.score}/100, ${verify.failures} blocking (${verify.verifiedAt.slice(0, 10)}).` : 'Not run yet.'}${verified ? '' : ' Run `/atria:verify` until it passes.'}`,
    `- [${deploy.repo ? 'x' : ' '}] **The site is on GitHub**${deploy.repo ? `: \`${deploy.repo}\`` : ' (see `/atria:deploy`)'}.`,
    `- [ ] **Write down your current DNS records** for \`${domain}\` and \`${other}\` (a screenshot is fine). This is your way back.`,
    `- [ ] **Keep the WordPress hosting** for 30 days after launch. Don't cancel it yet.`,
    '',
  );

  // ---- 1. connect GitHub ----
  L.push('## 1. Connect the repository to Cloudflare', '');
  L.push(
    '1. Open [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create application**.',
    '2. Choose **GitHub**. Allow Cloudflare access to the repository when GitHub asks (you can limit it to this one repository).',
    `3. Select \`${repo}\` and fill in:`,
    '',
    '| Field | Enter |',
    '|---|---|',
    `| Project / Worker name | \`${worker}\` (must match exactly, or the build fails) |`,
    '| Git branch | `main` |',
    '| Build command | `pnpm build` |',
    '| Deploy command | `npx wrangler deploy` (the default; no `--env staging`) |',
    '| Root directory | leave empty |',
    '| Build variables | none needed |',
    '',
    `4. Select **Save and Deploy** and wait for the build to finish (about 2 minutes).`,
    `5. Open the \`${worker}.<your-account>.workers.dev\` link it shows and click through a few pages.`,
    '',
    'From now on, every push to `main` redeploys the site automatically.',
    '',
  );

  // ---- 2. settings and secrets ----
  L.push('## 2. Secrets and email', '');
  if (secrets.length) {
    L.push(`In the Worker \`${worker}\` → **Settings** → **Variables & Secrets** → **Add**, type **Secret**:`, '', '| Name | Where to find the value |', '|---|---|');
    for (const [n, w] of secrets) L.push(`| \`${n}\` | ${w} |`);
    L.push('');
  }
  if (plan?.delivery.turnstile && workerForms) L.push(`- **Turnstile:** in your widget's settings, add \`${domain}\` to the hostnames.`);
  if (plan?.delivery.service === 'email-routing' && workerForms)
    L.push(`- **Email Routing:** on \`${domain}\` → **Email** → **Email Routing**, check it is on and ${[...new Set(plan.forms.filter((f) => f.handling === 'worker' && f.destination).map((f) => `\`${f.destination}\``))].join(', ')} shows as verified.`);
  if (!secrets.length && !workerForms) L.push('Nothing to set: the site has no forms that send email through Cloudflare.');
  L.push('');

  // ---- 3. domain on Cloudflare ----
  L.push(`## 3. ${onCf ? 'Your domain is already on Cloudflare' : 'Add your domain to Cloudflare'}`, '');
  if (onCf) L.push(`\`${domain}\` already uses Cloudflare nameservers, so skip to step 4.`, '');
  else
    L.push(
      `Your DNS is at **${host.dnsProvider ?? 'another provider'}**. Custom domains on Cloudflare need the domain's DNS on Cloudflare (the free plan is enough). This step alone does **not** change your site.`,
      '',
      '1. Cloudflare dashboard → **Add a domain** → enter `' + domain.replace(/^www\./, '') + '` → Free plan.',
      '2. Check the imported DNS records match the ones you wrote down (email records especially: MX, SPF, DKIM).',
      `3. At your domain registrar, replace the nameservers with the two Cloudflare shows. Every registrar's screen looks different; Cloudflare's guide covers the common ones: [Change your nameservers](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/).`,
      '4. Wait until Cloudflare emails you that the domain is **Active** (usually under an hour, up to 24).',
      '',
    );

  // ---- 4. go live ----
  L.push('## 4. Go live', '', 'Pick a quiet hour. The switch takes a few minutes.', '');
  L.push(
    `1. **DNS** → **Records**: delete the \`A\`, \`AAAA\` or \`CNAME\` records for \`${domain}\`${host.hosting ? ` (they point at ${host.hosting})` : ''}. Leave MX and TXT records alone: they carry your email.`,
    `2. Straight after: Worker \`${worker}\` → **Settings** → **Domains & Routes** → **Add** → **Custom Domain** → \`${domain}\` → **Add Custom Domain**. Cloudflare creates the DNS record and the certificate.`,
    `3. **${other}** → ${host.wwwBehaviour ? `today it does: ${host.wwwBehaviour}. ` : ''}Keep that redirect: delete its old record, add a proxied \`AAAA\` record \`${other.split('.')[0] === 'www' ? 'www' : other}\` → \`100::\`, then **Rules** → **Redirect Rules** → template **Redirect from ${www ? 'root to WWW' : 'WWW to root'}**.`,
    `4. Open https://${domain} in a private window. You should see the new site.`,
    '',
  );

  // ---- 5. check ----
  L.push('## 5. Check in the first hour', '');
  L.push(
    `- Run \`/atria:verify ${domain} https://${domain}\`. This time the live robots.txt and canonicals are checked too. It must pass.`,
    ...(workerForms ? ['- Send one message through each contact form and check it arrives.'] : []),
    `- Worker \`${worker}\` → **Settings** → **Domains & Routes** → \`workers.dev\` → **Disable**, so only ${domain} serves the site.`,
    `- If you used a staging Worker (\`${worker}-staging\`), delete it: **Settings** → **Delete**.`,
    '',
  );

  // ---- 6. Google ----
  L.push('## 6. Tell Google', '', 'In [Google Search Console](https://search.google.com/search-console), property for `' + domain + '` (add it with the **Domain** option if you don\'t have one; Cloudflare can add the verification record for you):', '');
  L.push(
    `1. **Sitemaps** → submit ${sitemaps.map((s) => `\`https://${domain}/${s}\``).join(', ')}.`,
    '2. **URL inspection** → the home page and your 2–3 most important pages → **Request indexing**.',
    '',
  );

  // ---- 7. 30 days ----
  L.push('## 7. Watch for 30 days', '', '| When | Check |', '|---|---|');
  L.push(
    `| Day 1 | Forms arrive. Search Console → **Pages** shows no jump in "Not found (404)". |`,
    `| Day 3 | Cloudflare → Worker → **Observability**: no errors. Re-run \`/atria:verify ${domain} https://${domain}\`. |`,
    '| Day 7 | Search Console → **Performance**: clicks and impressions near the week before launch. A small dip is normal. |',
    '| Day 14 | Sitemaps show as **Success** with pages discovered. Spot-check any page that lost clicks. |',
    '| Day 30 | Traffic back to normal: take a last WordPress backup (export + uploads), then cancel the old hosting. |',
    '',
  );

  // ---- rollback ----
  L.push(
    '## If something goes wrong',
    '',
    `Remove the custom domain (Worker → **Settings** → **Domains & Routes**), then recreate the DNS records you wrote down. WordPress is live again within minutes, which is why it stays for 30 days.`,
    '',
  );
  return L.join('\n') + '\n';
}
