# Contributing

Atria audits WordPress sites and migrates them to Astro on Cloudflare. It works on other people's websites, so every change must keep its safety boundaries.

## Boundaries

- Every step that writes files, creates a repository or deploys asks the site owner first. Keep it that way.
- Atria never touches the live site or DNS. Go-live is a guide the owner follows.
- Secrets never go into chat, reports, git or the generated site. They go through `wrangler secret put` in the owner's own terminal.
- No telemetry and no calls to services other than the site being migrated, the owner's own GitHub and Cloudflare accounts, and the npm registry (which serves the pinned Atria CLI and, on request, Playwright).
- HYPHN Labs owns and licenses the repository under Apache-2.0. Contributions must be your own work or carry compatible, documented provenance.

## Where things live

- `plugins/atria/skills/<action>/SKILL.md`: the skills. They are the single source for both Claude Code and Codex. Each one runs the CLI as `npx -y @hyphnlabs/atria@<version>`, written out in full, and asks before the first download.
- `plugins/atria/` may hold only Markdown, JSON, YAML, text and images (the plugin directory refuses scripts, `bin/` and executables from organisations that aren't Verified), and skills must not use `allowed-tools` beyond Read, Grep, Glob and LS. `node scripts/check-plugin.mjs` checks this, and CI runs it.
- `plugins/atria-codex/`: generated. Never edit it by hand. Run `pnpm build:codex` after any change under `plugins/atria/`.
- `packages/engine/`: the engine behind the CLI.
- `packages/cli/`: the npm package `@hyphnlabs/atria`, which bundles the engine and the template. `pnpm bundle` builds it into `packages/cli/dist/` (git-ignored). The plugins don't contain it; the skills run the pinned version from npm.
- Versions: the plugin version (`plugins/atria/.claude-plugin/plugin.json` and the marketplace entry) and the CLI version (`packages/cli/package.json`, pinned in every skill) move independently. Change them only with `node scripts/version.mjs plugin <version>` or `node scripts/version.mjs cli <version>`. See [RELEASING.md](RELEASING.md).
- `packages/template/`: the Astro + Cloudflare Worker template the builder copies.

## Before you open a pull request

```bash
pnpm install
pnpm bundle
pnpm test
pnpm typecheck
pnpm check:codex
node scripts/version.mjs --check
node scripts/check-plugin.mjs
claude plugin validate --strict ./plugins/atria
```

To try the skills against your local CLI instead of the published one, install your build into the folder you test in. `npx` uses a matching version from the folder's `node_modules` before it downloads anything, and the version in `packages/cli/package.json` always equals the skills' pin (CI checks it), so the skills' own command runs your build unchanged:

```bash
pnpm bundle
```

```bash
mkdir -p ~/atria-test && cd ~/atria-test && echo '{"private":true}' > package.json
```

```bash
npm install --no-save /path/to/Atria/packages/cli
```

A folder install is a link, so re-running `pnpm bundle` updates it. To test the exact tarball instead, run `npm pack` in `packages/cli` and install the `.tgz`. Then start Claude Code from that folder with `claude --plugin-dir /path/to/Atria/plugins/atria`. To skip the build entirely, tell Claude to run `node /path/to/Atria/packages/engine/src/cli.ts` in place of the `npx` command.

Test against a site you own or a local fixture. Never commit real site data, credentials or personal information; `.atria/` is git-ignored for that reason.

## Pull requests

Keep changes small and say:

- which step (audit, readiness, extract, seo, look, features, deploy, verify, launch) the change affects;
- what changes for the site owner, and whether any new action needs their approval;
- how you tested it;
- any privacy or security impact.

Security issues go through [SECURITY.md](SECURITY.md), not public issues.
