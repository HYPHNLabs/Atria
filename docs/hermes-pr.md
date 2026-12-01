# Hermes plugin catalog pull request (draft, not opened)

Hermes Agent lists plugins in its catalog through a pull request to [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) that adds one file, `plugin-catalog/<name>.yaml`. A maintainer reviews the plugin at the pinned commit and merges. Only the repository's owner or a major contributor may submit, so this PR comes from a HYPHNLabs maintainer's GitHub account. Rules: [plugin-catalog/README.md](https://github.com/NousResearch/hermes-agent/blob/main/plugin-catalog/README.md) and [Submitting to the plugin catalog](https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/catalog-submission).

## Before opening it

1. Merge the branch that adds `plugins/atria-hermes` to `main`, and make sure this repository is public.
2. Pick the commit to pin: the `main` commit that holds the version you want listed (`git rev-parse origin/main`, all 40 characters). Put it in `sha:` below.
3. Check the plugin at that commit, as the catalog CI will:

   ```bash
   git checkout <sha>
   hermes plugins validate plugins/atria-hermes --install-deps
   ```

   Then install it from GitHub and run `/atria:audit` once on a site you own (`hermes plugins install HYPHNLabs/Atria/plugins/atria-hermes --ref <sha> --enable`), and remove it again with `hermes plugins remove atria`.

4. The catalog's attribution check fails a PR whose commit email is not mapped to a GitHub login. Commit with your GitHub noreply address (`<id>+<login>@users.noreply.github.com`), which needs no mapping and keeps your email private. Otherwise the PR must also add `contributors/emails/<commit email>` containing your GitHub login.

## The file: `plugin-catalog/atria.yaml`

```yaml
name: atria
repo: https://github.com/HYPHNLabs/Atria
sha: <40-character commit sha on main>
subdir: plugins/atria-hermes
title: Atria
description: >-
  Audit a WordPress site and migrate it to Astro on Cloudflare one step at a time:
  audit, readiness checklist, content extraction, SEO freeze and redirect plan,
  look and feel, forms and other features, private staging deploy, URL-by-URL
  verification against the original, and a go-live guide the owner follows. Nine
  skills, run as /atria:audit, /atria:seo and so on. Portable Agent Plugins v1
  package (plugin.json + skills/), no plugin code. Every step says what it will run
  and asks before running it, using the clarify tool, and stops in unattended runs.
  Disclosure — each step runs shell commands: the Atria CLI through npx at a pinned
  version of @hyphnlabs/atria from npm (downloaded on first use), and in some steps
  pnpm install, gh and wrangler. Reads the public pages, robots.txt, sitemaps and
  DNS records of the site the user names; optionally downloads Playwright's
  Chromium (about 150 MB) after asking; the deploy and launch steps use the user's
  own gh and wrangler sign-ins to create a private GitHub repository and deploy to
  their Cloudflare account. Writes reports and the rebuilt site to .atria/<host>/
  in the current folder. No telemetry, no background processes, no stored
  credentials, no self-updater. The live site and DNS are never changed.
maintainer: HYPHNLabs
tier: community
category: tools
docs_url: https://github.com/HYPHNLabs/Atria#readme
version: "0.1.2"
platforms: []
capabilities:
  provides_tools: []
  provides_hooks: []
  provides_middleware: []
  requires_env: []
```

Set `version` to the plugin version in `plugins/atria-hermes/plugin.json` at the pinned commit.

## Pull request

**Title:** `feat(plugin-catalog): add atria plugin`

**Body:**

> Adds Atria to the plugin catalog. This is an owner submission: HYPHNLabs maintains github.com/HYPHNLabs/Atria.
>
> **What it is**
> Atria audits a WordPress site and migrates it to Astro on Cloudflare one step at a time. The plugin is an Agent Plugins v1 package (`plugin.json` and `skills/`) under `plugins/atria-hermes` in a monorepo, so the entry sets `subdir`. It is nine Markdown skills, run as `/atria:audit`, `/atria:readiness`, `/atria:extract`, `/atria:seo`, `/atria:look`, `/atria:features`, `/atria:deploy`, `/atria:verify` and `/atria:launch`. No plugin code, MCP servers, hooks, environment variables, binaries, telemetry or self-updater. The package is generated from the project's Claude Code plugin, and CI checks they match.
>
> **Shell, network and data (rule 13)**
> - Each step runs shell commands through the terminal tool, so Hermes's approval rules apply. The skill says what it will run and asks with the clarify tool before running anything. With nobody to answer (cron, an unattended run) it stops instead of going ahead (rule 12).
> - The commands: the Atria CLI as `npx -y @hyphnlabs/atria@<pinned version>`, which downloads the open-source CLI from npm on first use (Apache-2.0, source in the same repository); in some steps `pnpm install` in the generated site folder, `gh` and `wrangler`.
> - Network: the public pages, robots.txt, sitemaps and DNS records of the site the user names; npm; Playwright's download servers only if the user agrees to the one-time screenshot setup; GitHub and Cloudflare only in the deploy and launch steps, through the user's own `gh` and `wrangler` sign-ins.
> - Files: reports, extracted content and the rebuilt site go to `.atria/<host>/` in the current folder. Atria reads no credential stores; the user signs in to `gh` and `wrangler` themselves.
> - The live site and its DNS are never changed. Going live is a guide the owner follows.
>
> **Pin**
> `<sha>`, Atria plugin version `<version>`.
>
> **Validation**
> - `hermes plugins validate plugins/atria-hermes --install-deps` at the pinned commit: passed, security scan "safe".
> - Installed with `hermes plugins install HYPHNLabs/Atria/plugins/atria-hermes --enable` and ran the audit step against a local test site: it asked before running the CLI, then wrote its report.

## After it merges

- Users install with `hermes plugins install atria`.
- To ship an update, open a new PR that bumps `sha` (and `version`) in `plugin-catalog/atria.yaml`. Reviewers read the commit range being adopted.
