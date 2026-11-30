// Deploy preflight: everything that must be true before the site goes to a
// Cloudflare staging URL, checked locally. It never deploys, creates repos or
// touches DNS itself; the skill runs those steps with the owner's approval.
//
// Owner settings live in .atria/<host>/deploy.json (written by the skill):
//   { "stagingDomain": "example-com.atria.hyphnlabs.com", "turnstileSiteKey": "0x4…",
//     "repo": "owner/name", "stagingUrl": "https://…", "deployedAt": "…" }
// Only public values go there. Secrets are set with `wrangler secret put`.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, type Workspace } from '../workspace.ts';
import type { FeaturePlan } from '../features/plan.ts';

export type DeploySettings = { stagingDomain?: string; turnstileSiteKey?: string; repo?: string; stagingUrl?: string; deployedAt?: string };
export type Check = { id: string; label: string; status: 'ok' | 'todo' | 'blocker' | 'info'; detail: string; fix?: string };
export type DeployCheck = { site: string; worker: string; checks: Check[]; secrets: { name: string; why: string }[]; ready: boolean };

export const readDeploySettings = (ws: Workspace) => readJson<DeploySettings>(join(ws.root, 'deploy.json')).catch(() => ({}) as DeploySettings);

function run(cmd: string, args: string[], cwd?: string, timeout = 20_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((done) =>
    execFile(cmd, args, { cwd, timeout, env: { ...process.env, NO_COLOR: '1', WRANGLER_SEND_METRICS: 'false' } }, (err, stdout, stderr) =>
      done({ ok: !err, out: `${stdout}${stderr}`.trim() }),
    ),
  );
}

/** wrangler.jsonc as written by `atria build` is plain JSON; strip comments anyway in case it was edited. */
async function readWrangler(file: string): Promise<Record<string, any> | null> {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\s*\/\/.*$/gm, ''));
  } catch {
    return null;
  }
}

export async function deployCheck(ws: Workspace, opts: { site?: string; online?: boolean } = {}): Promise<DeployCheck> {
  const site = opts.site ?? join(ws.root, 'site');
  const settings = await readDeploySettings(ws);
  const plan = await readJson<FeaturePlan>(join(ws.root, 'features.json')).catch(() => null);
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const secrets: DeployCheck['secrets'] = [];

  // ---- the built site ----
  const wrangler = await readWrangler(join(site, 'wrangler.jsonc'));
  if (!wrangler) {
    add({ id: 'site', label: 'Site built', status: 'blocker', detail: `No wrangler.jsonc in ${site}.`, fix: 'atria build <site>' });
    return { site, worker: '', checks, secrets, ready: false };
  }
  const worker = String(wrangler.name);
  add({ id: 'site', label: 'Site built', status: 'ok', detail: site });
  add({ id: 'deps', label: 'Dependencies installed', status: existsSync(join(site, 'node_modules')) ? 'ok' : 'todo', detail: 'Wrangler, Astro and Pagefind come from the site’s own packages.', fix: 'pnpm install' });

  // ---- dry-run mode must never reach a real deploy ----
  const devVars = existsSync(join(site, '.dev.vars')) ? await readFile(join(site, '.dev.vars'), 'utf8') : '';
  const dryVar = [wrangler.vars, wrangler.env?.staging?.vars].some((v) => v && 'FORM_DRY_RUN' in v);
  if (dryVar) add({ id: 'dry-run', label: 'Form dry-run off', status: 'blocker', detail: 'FORM_DRY_RUN is set in wrangler.jsonc, so forms would never send.', fix: 'Remove FORM_DRY_RUN from wrangler.jsonc' });
  else if (/FORM_DRY_RUN/.test(devVars)) add({ id: 'dry-run', label: 'Form dry-run off', status: 'blocker', detail: '.dev.vars still has FORM_DRY_RUN from local testing.', fix: 'rm .dev.vars' });
  else add({ id: 'dry-run', label: 'Form dry-run off', status: 'ok', detail: 'No dry-run settings.' });

  const gitignore = existsSync(join(site, '.gitignore')) ? await readFile(join(site, '.gitignore'), 'utf8') : '';
  const missingIgnores = ['node_modules', '.dev.vars', '.env', '.wrangler'].filter((p) => !gitignore.split('\n').some((l) => l.trim().replace(/\/$/, '') === p));
  add({
    id: 'gitignore',
    label: 'Local secrets kept out of git',
    status: missingIgnores.length ? 'blocker' : 'ok',
    detail: missingIgnores.length ? `.gitignore does not list: ${missingIgnores.join(', ')}` : '.dev.vars, .env, node_modules and .wrangler are ignored.',
    fix: missingIgnores.length ? `printf '${missingIgnores.join('\\n')}\\n' >> .gitignore` : undefined,
  });

  // ---- tools and sign-ins (read-only commands) ----
  const node = Number(process.versions.node.split('.')[0]);
  add({ id: 'node', label: 'Node 22+', status: node >= 22 ? 'ok' : 'blocker', detail: `Node ${process.versions.node}` });

  const gh = await run('gh', ['auth', 'status']);
  const ghMissing = /ENOENT|not found/i.test(gh.out);
  add({
    id: 'github',
    label: 'GitHub CLI signed in',
    status: gh.ok ? 'ok' : 'todo',
    detail: gh.ok ? (gh.out.match(/account (\S+)/)?.[1] ? `Signed in as ${gh.out.match(/account (\S+)/)![1]}` : 'Signed in') : ghMissing ? 'GitHub CLI not installed.' : 'Not signed in.',
    fix: ghMissing ? 'brew install gh' : gh.ok ? undefined : 'gh auth login',
  });

  const isRepo = existsSync(join(site, '.git'));
  const remote = isRepo ? await run('git', ['remote', 'get-url', 'origin'], site) : { ok: false, out: '' };
  add({
    id: 'repo',
    label: 'Git repository',
    status: remote.ok ? 'ok' : 'todo',
    detail: remote.ok ? remote.out : isRepo ? 'Local repository with no GitHub remote yet.' : 'Not a git repository yet.',
    fix: remote.ok ? undefined : `gh repo create ${settings.repo ?? '<owner>/<name>'} --private --source . --push`,
  });

  if (opts.online !== false && existsSync(join(site, 'node_modules', '.bin', 'wrangler'))) {
    const who = await run(join(site, 'node_modules', '.bin', 'wrangler'), ['whoami'], site, 30_000);
    const signedIn = who.ok && !/not authenticated|You are not/i.test(who.out);
    const account = who.out.match(/associated with the email (\S+)/)?.[1];
    add({ id: 'cloudflare', label: 'Cloudflare signed in', status: signedIn ? 'ok' : 'todo', detail: signedIn ? (account ? `Signed in as ${account.replace(/\.$/, '')}` : 'Signed in') : 'Not signed in.', fix: signedIn ? undefined : 'npx wrangler login' });
  } else add({ id: 'cloudflare', label: 'Cloudflare signed in', status: 'todo', detail: opts.online === false ? 'Not checked (offline run).' : 'Not checked (install dependencies first).', fix: 'npx wrangler whoami' });

  // ---- where staging lives ----
  add({
    id: 'staging',
    label: 'Staging address',
    status: 'ok',
    detail: settings.stagingDomain
      ? `${settings.stagingDomain} (custom domain; its zone must be in the same Cloudflare account)`
      : `${worker}-staging.<your-subdomain>.workers.dev (free, no DNS needed)`,
  });
  add({ id: 'noindex', label: 'Staging hidden from search', status: wrangler.env?.staging?.vars?.STAGING === '1' ? 'ok' : 'blocker', detail: 'Every staging response carries X-Robots-Tag: noindex and robots.txt disallows all.', fix: 'atria build <site> (regenerates wrangler.jsonc with the staging environment)' });
  add({ id: 'production', label: 'Live site untouched', status: 'info', detail: 'This step deploys staging only. DNS and the production Worker are left for /atria:launch.' });

  // ---- features that need the owner's accounts ----
  if (plan) {
    if (plan.open.length) add({ id: 'features', label: 'Feature questions settled', status: 'todo', detail: `${plan.open.length} still open: ${plan.open[0]}`, fix: '/atria:features' });
    const worker = plan.forms.filter((f) => f.handling === 'worker' && f.destination);
    if (worker.length) {
      if (plan.delivery.service === 'email-routing') {
        const to = [...new Set(worker.map((f) => f.destination!))];
        add({
          id: 'email-routing',
          label: 'Email Routing ready',
          status: 'todo',
          detail: `Email Routing must be on for the sending domain${plan.delivery.from ? ` (${plan.delivery.from.split('@')[1]})` : ''}, and ${to.join(', ')} verified as destination address${to.length > 1 ? 'es' : ''}. Checked by the owner in the Cloudflare dashboard.`,
          fix: 'Cloudflare dashboard → the domain → Email → Email Routing → Destination addresses',
        });
      }
      if (plan.delivery.service === 'resend') secrets.push({ name: 'RESEND_API_KEY', why: 'sends form emails through Resend' });
      if (!plan.delivery.from) add({ id: 'from', label: 'Sender address', status: 'todo', detail: 'No "from" address chosen. It must be on a domain you control.', fix: 'Set delivery.from in features-decisions.json, then atria features and atria build' });
    }
    if (plan.delivery.turnstile && worker.length) {
      add({
        id: 'turnstile',
        label: 'Turnstile site key',
        status: settings.turnstileSiteKey ? 'ok' : 'todo',
        detail: settings.turnstileSiteKey ? 'Site key recorded (public; built into the pages).' : 'Create a Turnstile widget for the staging and live hostnames, then record its public site key.',
        fix: settings.turnstileSiteKey ? undefined : 'Cloudflare dashboard → Turnstile → Add widget',
      });
      secrets.push({ name: 'TURNSTILE_SECRET_KEY', why: 'verifies the spam check on form submissions' });
    }
  }

  return { site, worker, checks, secrets, ready: !checks.some((c) => c.status === 'blocker' || c.status === 'todo') };
}
