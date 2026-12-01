// Shared pieces for the platform packages that scripts/build-plugins.mjs generates from plugins/atria.

import { readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
export const SRC = join(ROOT, 'plugins/atria');
/** The plugin icon. Every target copies it from here, so a new icon reaches all of them on the next build. */
export const ICON = join(SRC, '.claude-plugin/icon.png');
export const GENERATOR = 'scripts/build-plugins.mjs';

/** The Claude Code plugin manifest: the source of the name, version, author and links for every target. */
export function source() {
  return JSON.parse(readFileSync(join(SRC, '.claude-plugin/plugin.json'), 'utf8'));
}

/** Identity fields shared by the Agent Plugins style manifests (Codex, Hermes). */
export function identity(src = source()) {
  return {
    name: src.name,
    version: src.version,
    description: src.description,
    author: src.author,
    homepage: src.homepage,
    repository: src.repository,
    license: src.license,
    keywords: src.keywords,
  };
}

/** A shorter description for listings that cap it (Antigravity recommends 120-160 characters). */
export const SHORT_DESCRIPTION =
  'Audit a WordPress site and migrate it to Astro on Cloudflare, one step at a time. Every step asks first. Runs the open-source Atria CLI from npm.';

export const LONG_DESCRIPTION =
  'Atria audits a WordPress site and migrates it to Astro on Cloudflare one step at a time: audit, readiness checklist, content extraction, SEO freeze and redirect plan, look and feel, interactive features (forms, newsletter, popups, search, analytics), private staging deploy, URL-by-URL verification against the original, and an owner-followed go-live guide. Every step asks before it changes anything, and the live site and DNS are never touched. Runs locally with the atria CLI (Node 22+, downloaded from npm on first use), so it needs a local agent with shell access.';

// Listing text per step: [display name, short description].
export const SKILL_TITLES = {
  audit: ['Atria: Audit', 'Audit a WordPress site'],
  readiness: ['Atria: Readiness', 'Walk the readiness checklist'],
  extract: ['Atria: Extract', 'Extract content and layout'],
  seo: ['Atria: SEO', 'Freeze and plan SEO'],
  look: ['Atria: Look', 'Rebuild the look and feel'],
  features: ['Atria: Features', 'Rebuild forms, search, popups'],
  deploy: ['Atria: Deploy', 'Deploy to private staging'],
  verify: ['Atria: Verify', 'Verify staging URL by URL'],
  launch: ['Atria: Launch', 'Go-live guide for the owner'],
};
export const title = (action) => SKILL_TITLES[action] ?? [`Atria: ${action}`, `Atria ${action} step`];

/**
 * The text rewrites that turn a Claude Code skill into another platform's skill. Order matters.
 * `t` is the target: skillDir (what ${CLAUDE_SKILL_DIR} becomes), ask (how to phrase a question to the user),
 * invoke(action) (how the user runs a step), product (the agent's name).
 */
export function rewritesFor(t) {
  return [
    [/\$\{CLAUDE_SKILL_DIR\}/g, t.skillDir ?? '<skill-dir>'],
    [/"\$ARGUMENTS"/g, '"<site>"'],
    [/The site is `\$ARGUMENTS`\. If it is empty,/g, 'The site is the address the user gave, with any options they added. If they gave none,'],
    [/The site is `\$ARGUMENTS`\./g, 'The site is the address the user gave, with any options they added.'],
    [/`\$ARGUMENTS`/g, 'the site address the user gave (with any options they added)'],
    [/\$ARGUMENTS/g, 'the site address the user gave'],
    [/Use AskUserQuestion with these options:/g, t.ask.pick],
    [/Ask with AskUserQuestion/g, t.ask.ask],
    [/ with AskUserQuestion/g, t.ask.with],
    [/\/atria:([a-z-]+)/g, (_, action) => t.invoke(action)],
    [/\bClaude Code\b/g, t.product],
    [/\bClaude\b/g, 'the assistant'],
  ];
}

/** Ask phrasing for a platform with no documented question tool: ask in chat. */
export const ASK_IN_CHAT = { pick: 'Ask the user to pick one of these options:', ask: 'Ask the user', with: '' };
/** Ask phrasing for a platform with a named question tool. */
export const askWithTool = (tool) => ({ pick: `Use ${tool} with these options:`, ask: `Ask with ${tool}`, with: ` with ${tool}` });

// Anything left matching these after the rewrites means a new Claude-only token appeared in a skill:
// add a rewrite in rewritesFor instead of shipping it. Targets that keep /atria:<action> drop that pattern.
export const FORBIDDEN = [/CLAUDE_/, /AskUserQuestion/, /\$ARGUMENTS/, /\bClaude\b/];
export const FORBIDDEN_SLASH = /\/atria:/;

export const NPX_NOTE =
  'The Atria CLI runs through `npx` at the version pinned in the commands below (needs Node 22+; the first run downloads it from npm).';
export const UNATTENDED_NOTE =
  'If nobody can answer, as in a scheduled or unattended run, stop instead of going ahead.';

export const generatedComment = (action) =>
  `<!-- Generated from plugins/atria/skills/${action}/SKILL.md by ${GENERATOR}. Do not edit. -->`;

export function yamlString(s) {
  return JSON.stringify(s); // JSON strings are valid YAML double-quoted scalars
}

export const json = (data) => JSON.stringify(data, null, 2) + '\n';

export function listFiles(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p, base) : [relative(base, p)];
  });
}

export function parseSkill(text, file) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file}: missing YAML frontmatter`);
  const fields = [];
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!kv) throw new Error(`${file}: unsupported frontmatter line (keep frontmatter to single-line key: value): ${line}`);
    fields.push([kv[1], kv[2]]);
  }
  return { fields, body: m[2] };
}

/** The install-and-docs footer every generated README ends with. */
export function readmeFooter(src) {
  return `Every step asks before it changes anything. Reports are written to \`.atria/<host>/\` in the current folder. Needs Node 22+; the first run downloads the Atria CLI (\`@hyphnlabs/atria\` on npm), so it needs internet once.

Install and full documentation: ${src.repository}#readme. Licensed under Apache-2.0 (see LICENSE and NOTICE).
`;
}

export function rmIfExists(path) {
  rmSync(path, { force: true });
}
