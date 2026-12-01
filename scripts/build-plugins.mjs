#!/usr/bin/env node
// Builds every platform package from the Claude Code plugin (plugins/atria), the single source of truth.
//
// Each target in scripts/targets/ says how its platform names and invokes a skill, asks the user a question,
// and what manifest it needs. This script copies each skill, applies that target's text rewrites, fails if any
// Claude-only text survives, and writes the target's manifests. Never edit a generated package by hand.
//
//   node scripts/build-plugins.mjs                 rebuild every target
//   node scripts/build-plugins.mjs codex cursor    rebuild only these targets
//   node scripts/build-plugins.mjs --check         fail if any generated package is out of date (use in CI)
//   node scripts/build-plugins.mjs --pack [target] rebuild, then write upload archives to dist/ for targets that have one

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { FORBIDDEN, FORBIDDEN_SLASH, ROOT, SRC, generatedComment, listFiles, parseSkill, rewritesFor, source } from './targets/common.mjs';
import { TARGETS } from './targets/index.mjs';
import { versionProblems } from './version.mjs';

function rewrite(text, rules) {
  let out = text;
  for (const [re, to] of rules) out = out.replace(re, to);
  return out;
}

/** Builds target `t` into outDir (a package folder) and returns its root files ({ path: content }). */
function build(t, outDir) {
  const src = source();
  const rules = rewritesFor(t);
  const forbidden = t.keepsSlashCommands ? FORBIDDEN : [...FORBIDDEN, FORBIDDEN_SLASH];
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const actions = listFiles(join(SRC, 'skills'))
    .filter((f) => /^[^/]+\/SKILL\.md$/.test(f))
    .map((f) => f.split('/')[0])
    .sort();
  for (const action of actions) {
    const srcDir = join(SRC, 'skills', action);
    const file = `plugins/atria/skills/${action}/SKILL.md`;
    const { fields, body } = parseSkill(readFileSync(join(srcDir, 'SKILL.md'), 'utf8'), file);
    const get = (k) => fields.find(([key]) => key === k)?.[1];
    if (get('name') !== action) throw new Error(`${file}: name must be "${action}"`);

    const name = t.skillName(action);
    const front = t.frontmatter({ action, name, fields: fields.map(([k, v]) => [k, rewrite(v, rules)]) });
    const skill = `---\n${front.join('\n')}\n---\n\n${generatedComment(action)}\n\n${t.preamble(action)}\n\n${rewrite(body, rules).replace(/^\n+/, '')}`;
    for (const re of forbidden) {
      const hit = skill.split('\n').find((l) => re.test(l));
      if (hit) throw new Error(`${file}: Claude-only text survived the ${t.id} rewrite (${re}): ${hit.trim()}`);
    }
    const dstDir = join(outDir, 'skills', name);
    mkdirSync(dstDir, { recursive: true });
    writeFileSync(join(dstDir, 'SKILL.md'), skill);

    // Supporting files (references/, assets/) are copied, with the same text rewrites for Markdown.
    for (const rel of listFiles(srcDir)) {
      if (rel === 'SKILL.md') continue;
      const to = join(dstDir, rel);
      mkdirSync(dirname(to), { recursive: true });
      if (rel.endsWith('.md')) writeFileSync(to, rewrite(readFileSync(join(srcDir, rel), 'utf8'), rules));
      else cpSync(join(srcDir, rel), to);
    }
    t.skillExtras?.({ dir: dstDir, action, name });
  }

  for (const f of ['LICENSE', 'NOTICE']) cpSync(join(ROOT, f), join(outDir, f));
  t.package({ dir: outDir, actions, src });
  return t.rootFiles?.({ actions, src }) ?? {};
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

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const names = args.filter((a) => !a.startsWith('--'));
for (const n of names) if (!TARGETS[n]) throw new Error(`Unknown target "${n}". Targets: ${Object.keys(TARGETS).join(', ')}`);
const selected = (names.length ? names : Object.keys(TARGETS)).map((n) => TARGETS[n]);

if (flags.has('--check')) {
  const drift = versionProblems();
  if (drift.length) {
    console.error(`Versions have drifted. Run: node scripts/version.mjs plugin|cli <version>\n  ${drift.join('\n  ')}`);
    process.exit(1);
  }
  let failed = false;
  for (const t of selected) {
    const tmp = mkdtempSync(join(tmpdir(), `atria-${t.id}-`));
    try {
      const rootFiles = build(t, tmp);
      const problems = diffTrees(tmp, join(ROOT, t.out));
      for (const [rel, content] of Object.entries(rootFiles)) {
        const p = join(ROOT, rel);
        if (!existsSync(p) || readFileSync(p, 'utf8') !== content) problems.push(`changed: ${rel}`);
      }
      if (problems.length) {
        failed = true;
        console.error(`${t.out} (${t.label}) is out of date with plugins/atria. Run: node scripts/build-plugins.mjs ${t.id}\n  ${problems.join('\n  ')}`);
      } else console.log(`${t.out} (${t.label}) is up to date.`);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (failed) process.exit(1);
} else {
  for (const t of selected) {
    const outDir = join(ROOT, t.out);
    const rootFiles = build(t, outDir);
    for (const [rel, content] of Object.entries(rootFiles)) {
      mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
      writeFileSync(join(ROOT, rel), content);
    }
    const extra = Object.keys(rootFiles);
    console.log(`Built ${t.out} (${t.label})${extra.length ? ` and ${extra.join(', ')}` : ''}`);
    if (flags.has('--pack') && t.pack) {
      const file = t.pack({ dir: outDir, dist: join(ROOT, 'dist'), version: source().version });
      console.log(`Wrote ${relative(ROOT, file)}`);
    }
  }
}
