#!/usr/bin/env node
// One version for everything Atria ships. The source of truth is
// packages/cli/package.json (the npm package @hyphnlabs/atria); the plugins
// must carry the same version and the launcher must pin it.
//
//   node scripts/version.mjs --check   fail if any copy has drifted (CI, and build-codex --check)
//   node scripts/version.mjs 0.2.0     set the version everywhere, then rebuild the Codex package
//
// The Codex manifests are generated from the Claude plugin by scripts/build-codex.mjs.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = 'packages/cli/package.json';
const LAUNCHER = 'plugins/atria/bin/atria.mjs';
const LAUNCHER_RE = /^const VERSION = '([^']*)';/m;

const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const writeJson = (rel, data) => writeFileSync(join(ROOT, rel), JSON.stringify(data, null, 2) + '\n');

// Every place that must match the source, with how to read and write it.
const COPIES = [
  {
    file: 'plugins/atria/.claude-plugin/plugin.json',
    get: () => readJson('plugins/atria/.claude-plugin/plugin.json').version,
    set: (v) => writeJson('plugins/atria/.claude-plugin/plugin.json', { ...readJson('plugins/atria/.claude-plugin/plugin.json'), version: v }),
  },
  {
    file: '.claude-plugin/marketplace.json',
    get: () => readJson('.claude-plugin/marketplace.json').plugins.find((p) => p.name === 'atria')?.version,
    set: (v) => {
      // Rewrite only the version string so the file's hand formatting survives.
      const p = join(ROOT, '.claude-plugin/marketplace.json');
      writeFileSync(p, readFileSync(p, 'utf8').replace(/("version":\s*")[^"]*(")/, `$1${v}$2`));
    },
  },
  {
    file: LAUNCHER,
    get: () => readFileSync(join(ROOT, LAUNCHER), 'utf8').match(LAUNCHER_RE)?.[1],
    set: (v) => {
      const p = join(ROOT, LAUNCHER);
      writeFileSync(p, readFileSync(p, 'utf8').replace(LAUNCHER_RE, `const VERSION = '${v}';`));
    },
  },
];

export function sourceVersion() {
  return readJson(SOURCE).version;
}

/** Returns a list of drift problems; empty when every copy matches packages/cli/package.json. */
export function versionProblems() {
  const want = sourceVersion();
  return COPIES.flatMap(({ file, get }) => {
    const have = get();
    return have === want ? [] : [`${file} has ${have ?? 'no version'}, ${SOURCE} has ${want}`];
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (!arg || arg === '--check') {
    const problems = versionProblems();
    if (problems.length) {
      console.error(`Versions have drifted. Set them together with: node scripts/version.mjs <version>\n  ${problems.join('\n  ')}`);
      process.exit(1);
    }
    console.log(`All versions are ${sourceVersion()}.`);
  } else {
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(arg)) {
      console.error(`Not a semver version: ${arg}`);
      process.exit(1);
    }
    writeJson(SOURCE, { ...readJson(SOURCE), version: arg });
    for (const { set } of COPIES) set(arg);
    execFileSync(process.execPath, [join(ROOT, 'scripts/build-codex.mjs')], { stdio: 'inherit' });
    console.log(`Set version ${arg} in ${SOURCE}, ${COPIES.map((c) => c.file).join(', ')} and the Codex package.`);
  }
}
