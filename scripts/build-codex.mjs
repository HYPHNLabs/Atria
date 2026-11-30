#!/usr/bin/env node
// Builds the Codex / ChatGPT package (plugins/atria-codex) from the Claude Code plugin (plugins/atria).
//
// The Claude plugin is the single source of truth. This script copies each skill, renames it to
// atria-<action> so Codex invokes it as $atria-<action>, rewrites the few Claude Code-specific
// tokens, and writes the Codex manifests from plugins/atria/.claude-plugin/plugin.json.
// Never edit plugins/atria-codex by hand.
//
//   node scripts/build-codex.mjs          rebuild plugins/atria-codex
//   node scripts/build-codex.mjs --check  fail if plugins/atria-codex is out of date (use in CI)
//   node scripts/build-codex.mjs --zip    rebuild, then write dist/atria-codex-<version>.zip for upload

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionProblems } from './version.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'plugins/atria');
const OUT_REL = 'plugins/atria-codex';
// The launcher that runs the pinned @hyphnlabs/atria from npm. OpenAI's plugin ZIP documents only skills/,
// mcp.json and assets/, so instead of bin/ each Codex skill carries its own copy in scripts/.
const LAUNCHER = join(SRC, 'bin/atria.mjs');
const args = new Set(process.argv.slice(2));

// Skill-level listing text for agents/openai.yaml. The skill instructions themselves come from SKILL.md.
const SKILL_TITLES = {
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

const PREAMBLE = (action) => `<!-- Generated from plugins/atria/skills/${action}/SKILL.md by scripts/build-codex.mjs. Do not edit. -->

> **Paths in this skill.** \`<skill-dir>\` is the folder that holds this SKILL.md; use its absolute path in commands. \`<skill-dir>/scripts/atria.mjs\` runs the Atria CLI (needs Node 22+; the first run downloads it from npm, so it needs internet once). Wherever this skill says to ask the user, ask in chat and wait for the answer before going on.
`;

// Claude Code-specific tokens and their Codex equivalents. Order matters.
const REWRITES = [
  [/"\$\{CLAUDE_PLUGIN_ROOT\}\/bin\/atria"/g, 'node "<skill-dir>/scripts/atria.mjs"'],
  [/\$\{CLAUDE_SKILL_DIR\}/g, '<skill-dir>'],
  [/"\$ARGUMENTS"/g, '"<site>"'],
  [/The site is `\$ARGUMENTS`\. If it is empty,/g, 'The site is the address the user gave, with any options they added. If they gave none,'],
  [/The site is `\$ARGUMENTS`\./g, 'The site is the address the user gave, with any options they added.'],
  [/`\$ARGUMENTS`/g, 'the site address the user gave (with any options they added)'],
  [/\$ARGUMENTS/g, 'the site address the user gave'],
  [/Use AskUserQuestion with these options:/g, 'Ask the user to pick one of these options:'],
  [/Ask with AskUserQuestion/g, 'Ask the user'],
  [/ with AskUserQuestion/g, ''],
  [/\/atria:([a-z-]+)/g, '$atria-$1'],
  [/\bClaude Code\b/g, 'Codex'],
  [/\bClaude\b/g, 'the assistant'],
];
// Anything left matching these after the rewrites means a new Claude-only token appeared in a skill:
// add a rewrite above instead of shipping it.
const FORBIDDEN = [/CLAUDE_/, /AskUserQuestion/, /\$ARGUMENTS/, /\/atria:/, /\bClaude\b/];
// Claude Code-only frontmatter keys. disable-model-invocation maps to the Codex invocation policy.
const DROP_KEYS = new Set(['argument-hint', 'allowed-tools', 'disable-model-invocation', 'model', 'user-invocable']);

function parseSkill(text, file) {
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

function rewrite(text) {
  let out = text;
  for (const [re, to] of REWRITES) out = out.replace(re, to);
  return out;
}

function yamlString(s) {
  return JSON.stringify(s); // JSON strings are valid YAML double-quoted scalars
}

function listFiles(dir, base = dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p, base) : [relative(base, p)];
  });
}

function build(outDir) {
  const claude = JSON.parse(readFileSync(join(SRC, '.claude-plugin/plugin.json'), 'utf8'));
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const actions = readdirSync(join(SRC, 'skills')).filter((d) => existsSync(join(SRC, 'skills', d, 'SKILL.md'))).sort();
  for (const action of actions) {
    const srcDir = join(SRC, 'skills', action);
    const name = `atria-${action}`;
    const dstDir = join(outDir, 'skills', name);
    const file = `plugins/atria/skills/${action}/SKILL.md`;
    const { fields, body } = parseSkill(readFileSync(join(srcDir, 'SKILL.md'), 'utf8'), file);
    const get = (k) => fields.find(([key]) => key === k)?.[1];
    if (get('name') !== action) throw new Error(`${file}: name must be "${action}"`);

    const front = [`name: ${name}`];
    for (const [k, v] of fields) {
      if (k === 'name' || DROP_KEYS.has(k)) continue;
      front.push(`${k}: ${rewrite(v)}`);
    }
    const skill = `---\n${front.join('\n')}\n---\n\n${PREAMBLE(action)}\n${rewrite(body).replace(/^\n+/, '')}`;
    for (const re of FORBIDDEN) {
      const hit = skill.split('\n').find((l) => re.test(l));
      if (hit) throw new Error(`${file}: Claude-only text survived the Codex rewrite (${re}): ${hit.trim()}`);
    }
    mkdirSync(dstDir, { recursive: true });
    writeFileSync(join(dstDir, 'SKILL.md'), skill);

    // Supporting files (references/, assets/, scripts/) are copied, with the same text rewrites for Markdown.
    for (const rel of listFiles(srcDir)) {
      if (rel === 'SKILL.md') continue;
      const to = join(dstDir, rel);
      mkdirSync(dirname(to), { recursive: true });
      if (rel.endsWith('.md')) writeFileSync(to, rewrite(readFileSync(join(srcDir, rel), 'utf8')));
      else cpSync(join(srcDir, rel), to);
    }

    if (existsSync(join(srcDir, 'scripts/atria.mjs'))) throw new Error(`${file}: scripts/atria.mjs is reserved for the Codex launcher`);
    mkdirSync(join(dstDir, 'scripts'), { recursive: true });
    cpSync(LAUNCHER, join(dstDir, 'scripts/atria.mjs'));

    const [display, short] = SKILL_TITLES[action] ?? [`Atria: ${action}`, `Atria ${action} step`];
    // Claude Code hides these skills from the model (disable-model-invocation) so they run only on /atria:<action>.
    // Codex drops a skill with allow_implicit_invocation: false from the model's skill list entirely, which would
    // break "@atria, audit my site". So Codex keeps implicit invocation on; every skill still asks before it acts.
    const implicit = 'true';
    // Codex only: the skills need a local shell and Node, which ChatGPT doesn't have. Revisit when the remote MCP
    // server exists (ChatGPT could then run the audit through it).
    mkdirSync(join(dstDir, 'agents'), { recursive: true });
    writeFileSync(
      join(dstDir, 'agents/openai.yaml'),
      `# Generated by scripts/build-codex.mjs. Do not edit.\ninterface:\n  display_name: ${yamlString(display)}\n  short_description: ${yamlString(short)}\npolicy:\n  allow_implicit_invocation: ${implicit}\n  products:\n    - CODEX\n`,
    );
  }

  cpSync(join(SRC, 'assets'), join(outDir, 'assets'), { recursive: true });
  for (const f of ['LICENSE', 'NOTICE']) cpSync(join(ROOT, f), join(outDir, f));

  const iface = {
    displayName: 'Atria',
    shortDescription: 'WordPress to Astro migration',
    longDescription:
      'Atria audits a WordPress site and migrates it to Astro on Cloudflare one step at a time: audit, readiness checklist, content extraction, SEO freeze and redirect plan, look and feel, interactive features (forms, newsletter, popups, search, analytics), private staging deploy, URL-by-URL verification against the original, and an owner-followed go-live guide. Every step asks before it changes anything, and the live site and DNS are never touched. Runs locally with the atria CLI (Node 22+, downloaded from npm on first use), so it needs a local agent such as Codex with shell access.',
    developerName: claude.author.name,
    category: 'Developer Tools',
    capabilities: ['Interactive', 'Read', 'Write'],
    websiteURL: claude.homepage,
    supportURL: `${claude.repository}/issues`,
    privacyPolicyURL: claude.privacyPolicyUrl,
    termsOfServiceURL: claude.termsOfServiceUrl,
    defaultPrompt: [
      'Audit my WordPress site for a move to Astro',
      'Freeze my site\'s SEO before migrating',
      'Verify my staging site against the original',
    ],
    brandColor: '#191919',
    composerIcon: './assets/logo.png',
    logo: './assets/logo.png',
  };
  for (const [k, v] of Object.entries(iface)) if (v === undefined) delete iface[k];
  if (iface.shortDescription.length > 30 || iface.displayName.length > 30) throw new Error('Codex displayName/shortDescription must be 30 characters or fewer');

  const identity = {
    name: claude.name,
    version: claude.version,
    description: claude.description,
    author: claude.author,
    homepage: claude.homepage,
    repository: claude.repository,
    license: claude.license,
    keywords: claude.keywords,
  };
  // Portable Agent Plugins manifest (what the public directory ingests).
  const portable = {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
    ...identity,
    extensions: {
      'com.openai': {
        interface: iface,
        review: {
          prompts: [
            'Audit example.com for a migration from WordPress to Astro. Show me what is on the site, what is at risk and the readiness checklist.',
            'Run $atria-seo for example.com and walk me through the preserve-or-fix decisions.',
            'I have a staging URL for my rebuilt site. Use $atria-verify to compare it with the original, URL by URL.',
          ],
        },
      },
    },
  };
  // Codex compatibility overlay for local and older Codex clients. Kept identical in identity and presentation.
  const compat = { ...identity, skills: './skills/', interface: iface };
  writeFileSync(join(outDir, 'plugin.json'), JSON.stringify(portable, null, 2) + '\n');
  mkdirSync(join(outDir, '.codex-plugin'), { recursive: true });
  writeFileSync(join(outDir, '.codex-plugin/plugin.json'), JSON.stringify(compat, null, 2) + '\n');

  writeFileSync(
    join(outDir, 'README.md'),
    `# Atria for Codex and ChatGPT

Generated by \`scripts/build-codex.mjs\` from the Claude Code plugin in \`plugins/atria\`. Do not edit files here; edit \`plugins/atria\` and run \`node scripts/build-codex.mjs\`.

Atria audits a WordPress site and migrates it to Astro on Cloudflare one step at a time. Mention \`@atria\` and say what you want, or call a step directly:

${actions.map((a) => `- \`$atria-${a}\`: ${SKILL_TITLES[a]?.[1] ?? a}`).join('\n')}

Every step asks before it changes anything. Reports are written to \`.atria/<host>/\` in the current folder. Needs Node 22+; the first run downloads the Atria CLI (\`@hyphnlabs/atria\` on npm), so it needs internet once.

Install and full documentation: ${claude.repository}#readme. Licensed under Apache-2.0 (see LICENSE and NOTICE).
`,
  );
  return actions;
}

function diffTrees(a, b) {
  const fa = listFiles(a).sort();
  const fb = existsSync(b) ? listFiles(b).sort() : [];
  const problems = [];
  for (const f of new Set([...fa, ...fb])) {
    const pa = join(a, f);
    const pb = join(b, f);
    if (!existsSync(pa)) problems.push(`extra: ${f}`);
    else if (!existsSync(pb)) problems.push(`missing: ${f}`);
    else if (!readFileSync(pa).equals(readFileSync(pb))) problems.push(`changed: ${f}`);
  }
  return problems;
}

const outDir = join(ROOT, OUT_REL);
if (args.has('--check')) {
  const drift = versionProblems();
  if (drift.length) {
    console.error(`Versions have drifted. Run: node scripts/version.mjs <version>\n  ${drift.join('\n  ')}`);
    process.exit(1);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'atria-codex-'));
  try {
    build(tmp);
    const problems = diffTrees(tmp, outDir);
    if (problems.length) {
      console.error(`${OUT_REL} is out of date with plugins/atria. Run: node scripts/build-codex.mjs\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`${OUT_REL} is up to date.`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
} else {
  const actions = build(outDir);
  console.log(`Built ${OUT_REL}: ${actions.map((a) => `$atria-${a}`).join(', ')}`);
  if (args.has('--zip')) {
    const { version } = JSON.parse(readFileSync(join(outDir, 'plugin.json'), 'utf8'));
    const zip = join(ROOT, 'dist', `atria-codex-${version}.zip`);
    mkdirSync(dirname(zip), { recursive: true });
    rmSync(zip, { force: true });
    // One plugin at the archive root. No marketplace files, hooks or .app.json.
    execFileSync('zip', ['-qrX', zip, '.', '-x', '.DS_Store', '*/.DS_Store'], { cwd: outDir, stdio: 'inherit' });
    console.log(`Wrote ${relative(ROOT, zip)}`);
  }
}
