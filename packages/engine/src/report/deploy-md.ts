// Deploy report: preflight checks, then the exact steps to a staging URL.
// Every step that creates or publishes something is marked "ask first".
import type { DeployCheck, DeploySettings } from '../deploy/index.ts';

const ICON: Record<string, string> = { ok: '✅', todo: '⬜', blocker: '⛔', info: 'ℹ️' };

export function deployMarkdown(host: string, c: DeployCheck, s: DeploySettings): string {
  const L: string[] = [`# Deploy to staging — ${host}`, ''];
  L.push(c.ready ? '**Ready to deploy to staging.**' : `**Not ready yet:** ${c.checks.filter((x) => x.status === 'blocker').length} blocking, ${c.checks.filter((x) => x.status === 'todo').length} to do.`, '');
  L.push('| | Check | Detail | Fix |', '|---|---|---|---|');
  for (const x of c.checks) L.push(`| ${ICON[x.status]} | ${x.label} | ${x.detail} | ${x.fix ? `\`${x.fix}\`` : ''} |`);
  L.push('');
  if (c.secrets.length) {
    L.push('## Secrets', '', 'Set by the owner in their own terminal. Never pasted into chat, never committed.', '');
    for (const sec of c.secrets) L.push(`- \`npx wrangler secret put ${sec.name} --env staging\` — ${sec.why}`);
    L.push('');
  }
  L.push('## Steps', '', `Run inside \`${c.site}\`.`, '');
  L.push(
    '1. `pnpm install && pnpm build` — builds the pages and the search index.',
    `2. \`npx wrangler deploy --env staging --dry-run\` — bundles everything, uploads nothing.`,
    `3. **Ask first:** \`gh repo create ${s.repo ?? '<owner>/<name>'} --private --source . --push\` — private repository with the site's code.`,
    `4. **Ask first:** \`npx wrangler deploy --env staging\` — publishes ${s.stagingDomain ?? `\`${c.worker}-staging\` on workers.dev`}, hidden from search engines.`,
    ...(c.secrets.length ? ['5. Owner sets the secrets above, then the forms are tested with one real message.'] : []),
    '',
  );
  if (s.stagingUrl) L.push(`Last staging deploy: ${s.stagingUrl}${s.deployedAt ? ` (${s.deployedAt})` : ''}`, '');
  L.push('## Next step', '', '- **Continue:** `/atria:verify` compares the staging site with the frozen baseline and scores it.');
  return L.join('\n') + '\n';
}
