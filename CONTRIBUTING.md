# Contributing

Atria audits WordPress sites and migrates them to Astro on Cloudflare. It works on other people's websites, so every change must keep its safety boundaries.

## Boundaries

- Every step that writes files, creates a repository or deploys asks the site owner first. Keep it that way.
- Atria never touches the live site or DNS. Go-live is a guide the owner follows.
- Secrets never go into chat, reports, git or the generated site. They go through `wrangler secret put` in the owner's own terminal.
- No telemetry and no calls to services other than the site being migrated, the owner's own GitHub and Cloudflare accounts, and the npm registry (which serves the pinned Atria CLI and, on request, Playwright).
- HYPHN Labs owns and licenses the repository under Apache-2.0. Contributions must be your own work or carry compatible, documented provenance.

## Where things live

- `plugins/atria/skills/<action>/SKILL.md`: the skills. They are the single source for both Claude Code and Codex.
- `plugins/atria-codex/`: generated. Never edit it by hand. Run `pnpm build:codex` after any change under `plugins/atria/`.
- `packages/engine/`: the engine behind the CLI.
- `packages/cli/`: the npm package `@hyphnlabs/atria`, which bundles the engine and the template. `pnpm bundle` builds it into `packages/cli/dist/` (git-ignored). The plugins don't contain it; their launcher runs the pinned version from npm.
- `plugins/atria/bin/atria.mjs`: that launcher. Set `ATRIA_CLI` to run a local build through it instead of npm (see below).
- Versions: `packages/cli/package.json` is the single source. Change it only with `node scripts/version.mjs <version>`, which updates the plugin, the marketplace, the launcher pin and the Codex package together. See [RELEASING.md](RELEASING.md).
- `packages/template/`: the Astro + Cloudflare Worker template the builder copies.

## Before you open a pull request

```bash
pnpm install
pnpm bundle
pnpm test
pnpm typecheck
pnpm check:codex
claude plugin validate --strict ./plugins/atria
```

To try the skills against your local engine instead of the published CLI, point the launcher at it. Any of these work:

```bash
export ATRIA_CLI="$PWD/packages/engine/src/cli.ts"          # source, no build step
export ATRIA_CLI="$PWD/packages/cli"                        # after pnpm bundle
export ATRIA_CLI="$PWD/packages/cli/hyphnlabs-atria-<version>.tgz"  # after npm pack in packages/cli
```

Then start Claude Code with `claude --plugin-dir ./plugins/atria` from the same shell.

Test against a site you own or a local fixture. Never commit real site data, credentials or personal information; `.atria/` is git-ignored for that reason.

## Pull requests

Keep changes small and say:

- which step (audit, readiness, extract, seo, look, features, deploy, verify, launch) the change affects;
- what changes for the site owner, and whether any new action needs their approval;
- how you tested it;
- any privacy or security impact.

Security issues go through [SECURITY.md](SECURITY.md), not public issues.
