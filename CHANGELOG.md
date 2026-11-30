# Changelog

## 0.1.1 - 2026-11-30

### Changed

- Audits no longer show price estimates. The effort estimate is in hours only, in both the Markdown and HTML reports.
- HTML reports use the final Atria mark.

## 0.1.0 - 2026-11-30

First release.

### Added

- Claude Code plugin with nine skills run as `/atria:<action>`: audit, readiness, extract, seo, look, features, deploy, verify and launch.
- Codex package with the same skills, run as `$atria-<action>` or by mentioning `@atria`. It is generated from the Claude Code plugin by `scripts/build-codex.mjs`, so the two can't drift apart.
- `atria` CLI (Node 22+) built from `packages/engine` and published to npm as `@hyphnlabs/atria`. The plugins contain only a small launcher that runs the pinned version with `npx`, so the first run needs internet. The CLI offers: sample-based audit with readiness checklist and migration plan, content and layout extraction with per-builder playbooks, SEO freeze with redirect plan, look and feel capture and comparison, features plan, Astro + Cloudflare Worker site build, staging deploy preflight, URL-by-URL verification with a score out of 100, and a go-live guide.
- Claude Code marketplace (`.claude-plugin/marketplace.json`) and Codex marketplace (`.agents/plugins/marketplace.json`) in this repository.
- Apache-2.0 licence, NOTICE, contributing guide, security policy and code of conduct.

### Safety

- Every step that writes, creates a repository or deploys asks the owner first.
- The live site and DNS are never touched; launch is a guide the owner follows.
- Secrets go only through `wrangler secret put` in the owner's terminal.
