# Platforms

Atria's skills are written once, as the Claude Code plugin in `plugins/atria`. `scripts/build-plugins.mjs` generates a package for each other platform from it, with one module per platform in `scripts/targets/`, and CI fails if any generated package is out of date (`node scripts/build-plugins.mjs --check`). Never edit a generated package by hand.

Every package keeps the same promises:

- Each step says what it will run and asks before it runs anything or changes anything. If nobody can answer, as in a scheduled or unattended run, it stops.
- Each step runs the Atria CLI with `npx -y @hyphnlabs/atria@<version>`, pinned to an exact version and explained before the first run. The packages contain only Markdown, JSON, TOML and a PNG icon: no scripts, binaries or plugin code.
- The icon comes from `plugins/atria/.claude-plugin/icon.png`, so a new icon reaches every package on the next build.

The skills need a local shell and Node 22+, so they work in desktop and terminal agents, not in cloud-only or chat-only ones.

| Platform | Package | Run a step | Status |
|---|---|---|---|
| Claude Code | `plugins/atria` (source) | `/atria:audit` | Directory submission under review |
| Codex | `plugins/atria-codex` | `$atria-audit` or `@atria` | Skills-only draft refused; needs the remote MCP server (see below) |
| Cursor and Grok Build | `plugins/atria-cursor` | `/atria-audit` | Built, not submitted |
| Antigravity (app and CLI) | `plugins/atria-antigravity` | `/atria-audit` | Built and tested, not submitted |
| Hermes Agent | `plugins/atria-hermes` | `/atria:audit` | Built and tested, catalog PR drafted, not opened |
| Gemini CLI | `plugins/atria-gemini` | `/atria:audit` | Built, not listed |

Name check, done before building each package (1 December 2026): nobody else uses "atria" in any of these marketplaces or registries. The closest names are listed under each platform. None is the same product or close enough in name and purpose to cause a refusal.

## OpenAI plugin directory: the "With MCP" route

OpenAI's plugin portal now refuses skills-only submissions ("We are not accepting more skills-only submissions at this time", shown on the Codex draft 0.1.2 on 1 December 2026), so the Codex plugin needs a remote MCP server to be listed. Its own docs also say "Adding an MCP server to an existing skills-only plugin is not currently supported" and "If your plugin uses an MCP server, include it in the initial ZIP" (https://developers.openai.com/plugins/deploy/submission, read 1 December 2026).

The plan:

- `packages/server` provides the MCP server: three read-only tools (`audit_site`, `get_audit`, `readiness_checklist`) over Streamable HTTP with no auth, at `https://mcp.atria.hyphnlabs.com/mcp`. It runs only the audit; the migration stays in the skills.
- Once it is live, the Codex package gains a root `.mcp.json` pointing at that URL, alongside the existing skills, and goes in as a **new** plugin draft (the skills-only draft cannot take an MCP server).
- Submission: connect the MCP URL with auth **None**, pass the domain-verification challenge (`/.well-known/openai-apps-challenge`, served by the service), scan tools, and add five positive and three negative test cases.

Requirements found, the exact steps and the test cases: [hosted-service.md](hosted-service.md#openai-plugin-directory-with-mcp). Hosting: [../deploy/README.md](../deploy/README.md). The same MCP URL can later be added as a Claude connector ([hosted-service.md](hosted-service.md#claude-connectors-later)).

**Status:** server built and tested locally; not deployed, not submitted.

## Cursor and Grok Build

Cursor's documentation now redirects to xAI's Grok Build documentation, and both read the same plugin format and share the marketplace at cursor.com/marketplace. So one package serves Cursor, the Grok Build desktop app (Agents Window) and the `grok` terminal app.

**Format:** a Cursor plugin: `.cursor-plugin/plugin.json` (`name`, `description`, `version`, `author`, `logo`, `skills`, links), `skills/atria-<step>/SKILL.md` and `assets/logo.png`. Skills are slash-command only (`disable-model-invocation: true`), as in Claude Code. Neither product documents a named question tool, so the skills ask in chat. The repository also has `.cursor-plugin/marketplace.json`, generated too, so the repository can be added as a marketplace.

**Install:**

- Cursor or the Grok Build desktop app, from this repository: Customize, then Install, then **From GitHub Repository**, and enter `https://github.com/HYPHNLabs/Atria`. It reads `.cursor-plugin/marketplace.json`.
- From a local checkout: copy `plugins/atria-cursor` to `~/.cursor/plugins/local/atria`, then run **Developer: Reload Window**.
- `grok` terminal app: `grok --plugin-dir ./plugins/atria-cursor` from a checkout, or copy the folder to `~/.grok/plugins/atria`. The documented `grok plugin marketplace add` command should also take this repository; its argument syntax is not documented, so check `grok plugin marketplace add --help`.
- After the marketplace listing: search for **Atria** in the marketplace panel and install it.

**Submit:** at https://cursor.com/marketplace/publish, submit the repository link (`https://github.com/HYPHNLabs/Atria`). The repository must be public. Every plugin and every update is reviewed by hand before it is listed.

**Tested:** the package is generated and checked in CI, and its pinned audit command ran against the local fixture site. Not tested: loading it in Cursor or Grok Build, because neither is installed on the build machine. Before submitting, install it locally as above and run `/atria-audit` once.

**Name check:** no plugin called Atria in the marketplace (searched for "atria", "aria" and "atrium" on cursor.com/marketplace, and read the official `cursor/plugins` catalog). Closest: `attio` (a CRM integration, two letters away).

**Sources** (read 30 November 2026): https://cursor.com/docs/reference/plugins.md and https://cursor.com/docs/plugins.md (both redirect to docs.grok.com/build/agents-window/…), https://docs.grok.com/build/agents-window/skills, https://docs.grok.com/build/features/skills-plugins-marketplaces, https://docs.grok.com/build/cli/reference.

## Antigravity (app and CLI)

The Antigravity app and the `agy` CLI share one plugin format and one install location (`~/.gemini/config/plugins/`), so one package serves both.

**Format:** an Antigravity plugin: `plugin.json` at the root (`name`, `displayName`, `description`, `version`, `logo`, `author`, links, `keywords`, `suggestedPrompts`), `skills/atria-<step>/SKILL.md`, `assets/logo.png` and `README.md`. Skills are slash-command only, as in Claude Code. Antigravity documents no question tool for skills, so they ask in chat.

**Install:**

- From a local checkout: `agy plugin install ./plugins/atria-antigravity`.
- From GitHub: `agy plugin install https://github.com/HYPHNLabs/Atria/tree/main/plugins/atria-antigravity`.
- In the app, plugins installed with `agy` appear under Customizations. After a marketplace listing: Customizations, then Marketplace (or `/plugin` in the CLI).

**Submit:** run `agy plugin validate --strict plugins/atria-antigravity` (it passes), then fill in Google's intake form linked from the build-plugins page ("Get your plugin in the marketplace", https://forms.gle/2EX5RFYPoJe1UgxR9). The marketplace has two catalogs, `antigravity-plugins-official` (Google) and `antigravity-plugins-partners`; the docs don't describe the review or its timeline.

**Tested:** `agy plugin validate --strict` passes. Installed with `agy plugin install` (all 9 skills listed), then ran `agy -p "/atria-audit <fixture site>"`: the skill loaded, explained the npm download and asked before running anything, and created no files. After a "yes" it ran the pinned CLI, wrote the report and offered the next step. Uninstalled afterwards.

**Name check:** no plugin called Atria in either catalog (cached catalogs from 20 and 23 November 2026, 60+ plugins). No name within two letters.

**Sources** (read 30 November 2026): https://antigravity.google/docs/skills, https://antigravity.google/docs/plugins, https://antigravity.google/docs/build-plugins, https://antigravity.google/docs/marketplace. `agy` 1.5.20.

## Hermes Agent

**Format:** a portable Agent Plugins v1 package: `plugin.json` at the root (Agent Plugins fields only) and `skills/<step>/SKILL.md`, with no plugin code. Hermes namespaces a plugin's skills by the plugin name, so the steps keep their Claude Code commands: `/atria:audit` and so on. Questions go through Hermes's `clarify` tool. Hermes has no slash-only switch for skills, so the model can also start a step when asked in plain words; it still asks before running anything.

**Install:**

- From GitHub: `hermes plugins install HYPHNLabs/Atria/plugins/atria-hermes --enable`.
- After a catalog listing: `hermes plugins install atria`.

Portable packages install disabled unless `--enable` is passed (or `hermes plugins enable atria` afterwards).

**Submit:** a pull request to `NousResearch/hermes-agent` that adds one file, `plugin-catalog/atria.yaml`, pinned to a commit of this repository. Only the repository's owner or a major contributor may submit. The exact file and PR text are in [hermes-pr.md](hermes-pr.md). Skills-only alternatives exist (`hermes skills install` from GitHub, or a skills registry), but they lose the `/atria:` commands and the catalog listing, so the plugin catalog is the recommended route.

**Tested:** `hermes plugins validate plugins/atria-hermes` passes, including the security scan ("safe"). Installed with `hermes plugins install` from a local clone with the subfolder and `--enable`; the plugin loaded with its skills. A one-shot run asking for the `atria:audit` skill against the fixture site loaded it, explained the npm download and asked before running anything; after a "yes" it ran the pinned CLI, wrote the report and offered the next step. Removed afterwards. Not tested: typing `/atria:audit` in an interactive session (one-shot mode doesn't accept plugin slash commands).

**Name check:** nothing called Atria in the plugin catalog (2,700 entries at the time) or the skills hub (`hermes skills search atria` across all sources). Closest: `aura` (a desktop video and visualiser plugin, two letters away), and unrelated skills such as "Beatra" and "Attraction".

**Sources** (read 30 November 2026): https://hermes-agent.nousresearch.com/docs/user-guide/features/skills, https://hermes-agent.nousresearch.com/docs/user-guide/features/plugins, https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/catalog-submission, https://github.com/NousResearch/hermes-agent/blob/main/plugin-catalog/README.md, https://github.com/NousResearch/hermes-agent/blob/main/CONTRIBUTING.md. Hermes Agent 0.23.1.

## Gemini CLI

Gemini CLI's documentation says it was replaced by the Antigravity CLI on 18 June 2026, and `agy plugin import gemini` moves extensions across. The extension gallery still runs, so this package is for people still on Gemini CLI. The Antigravity package is the one to promote.

**Format:** a Gemini CLI extension: `gemini-extension.json` (`name`, `version`, `description`), `skills/atria-<step>/SKILL.md` and `commands/atria/<step>.toml`. Gemini CLI activates skills itself, so each command (`/atria:audit` and so on, the same as Claude Code) tells it to activate the matching skill with the site the user typed; Gemini CLI asks the user before activating a skill. Questions go through Gemini CLI's `ask_user` tool.

**Install:**

- From a local checkout: `gemini extensions install ./plugins/atria-gemini` (or `gemini extensions link ./plugins/atria-gemini` while developing).
- From GitHub, once a release carries the archive (see below): `gemini extensions install https://github.com/HYPHNLabs/Atria`.

**Get listed:** Gemini CLI needs `gemini-extension.json` at the root of the repository or of a release archive, and this repository holds several packages. So: run `pnpm pack:plugins`, attach `dist/atria-gemini-<version>.tar.gz` (manifest at the archive root) to a GitHub release, and add the `gemini-cli-extension` topic to the repository. The gallery's crawler picks up tagged repositories daily; there is no form or review queue. Gemini CLI installs from the repository's latest release, so check this archive is attached to whichever release is marked latest.

**Tested:** the package is generated and checked in CI, and its pinned audit command ran against the local fixture site. Not tested: loading it in Gemini CLI, which is not installed on the build machine. Before tagging the repository, install it locally as above and run `/atria:audit` once.

**Name check:** no extension called Atria in the gallery (2,200 repositories) or among repositories with the `gemini-cli-extension` topic. Closest: `vmware-skills/VMware-Aria` (VMware operations tooling) and `ariaservice/arianet-ai` (an MCP integration), both one letter away from "aria", not "atria".

**Sources** (read 1 December 2026): https://geminicli.com/docs/extensions/ (updated 17 February 2026), https://geminicli.com/docs/extensions/reference/ and https://geminicli.com/docs/extensions/writing-extensions/ (14 May 2026), https://geminicli.com/docs/extensions/releasing/ (8 May 2026), https://geminicli.com/docs/cli/skills/ and https://geminicli.com/docs/cli/custom-commands/ (30 April 2026), https://geminicli.com/docs/reference/tools/.

## Adding a platform

1. Add `scripts/targets/<platform>.mjs` exporting `id`, `label`, `out`, `product`, `ask`, `invoke`, `skillName`, `frontmatter`, `preamble` and `package` (optionally `skillDir`, `keepsSlashCommands`, `skillExtras`, `rootFiles`, `pack`). The existing targets are the examples.
2. Register it in `scripts/targets/index.mjs`, run `node scripts/build-plugins.mjs <platform>`, and add its manifest to the JSON check in `.github/workflows/ci.yml`.
3. Check the name in that platform's marketplace or registry first, and record the result here.
