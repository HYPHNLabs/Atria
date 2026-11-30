# Contributing

Atria audits WordPress sites and migrates them to Astro on Cloudflare. It works on other people's websites, so every change must keep its safety boundaries.

## Boundaries

- Every step that writes files, creates a repository or deploys asks the site owner first. Keep it that way.
- Atria never touches the live site or DNS. Go-live is a guide the owner follows.
- Secrets never go into chat, reports, git or the generated site. They go through `wrangler secret put` in the owner's own terminal.
- No telemetry and no calls to services other than the site being migrated and the owner's own GitHub and Cloudflare accounts.
- HYPHN Labs owns and licenses the repository under Apache-2.0. Contributions must be your own work or carry compatible, documented provenance.

## Where things live

- `plugins/atria/skills/<action>/SKILL.md`: the skills. They are the single source for both Claude Code and Codex.
- `plugins/atria-codex/`: generated. Never edit it by hand. Run `pnpm build:codex` after any change under `plugins/atria/`.
- `packages/engine/`: the engine behind the bundled CLI. After changing it, run `pnpm --filter @atria/engine bundle`, then `pnpm build:codex`.
- `packages/template/`: the Astro + Cloudflare Worker template the builder copies.

## Before you open a pull request

```bash
pnpm install
pnpm --filter @atria/engine test
pnpm typecheck
pnpm check:codex
claude plugin validate --strict ./plugins/atria
```

Test against a site you own or a local fixture. Never commit real site data, credentials or personal information; `.atria/` is git-ignored for that reason.

## Pull requests

Keep changes small and say:

- which step (audit, readiness, extract, seo, look, features, deploy, verify, launch) the change affects;
- what changes for the site owner, and whether any new action needs their approval;
- how you tested it;
- any privacy or security impact.

Security issues go through [SECURITY.md](SECURITY.md), not public issues.
