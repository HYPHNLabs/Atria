#!/usr/bin/env node
// Atria has two versions, which move independently:
//
//   CLI version     packages/cli/package.json (the npm package @hyphnlabs/atria). Every skill runs the CLI
//                   as `npx -y @hyphnlabs/atria@<version>`, written out in the SKILL.md files, so each of those
//                   pins must equal this version, and this version must be published on npm before it reaches main.
//   Plugin version  plugins/atria/.claude-plugin/plugin.json and its entry in .claude-plugin/marketplace.json.
//                   The other platforms' manifests are generated from it by scripts/build-plugins.mjs. Bump it for any plugin
//                   change users should receive, including a new CLI pin. A plugin-only change needs no npm release.
//
//   node scripts/version.mjs --check            fail if a copy has drifted (CI, and build-plugins --check)
//   node scripts/version.mjs --check-published  also fail if the pinned CLI version is not on npm (needs network)
//   node scripts/version.mjs plugin 0.1.3       set the plugin version, then rebuild the generated packages
//   node scripts/version.mjs cli 0.2.0          set the CLI version and every skill's pin, then rebuild the generated packages

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = '@hyphnlabs/atria';
const CLI_SOURCE = 'packages/cli/package.json';
const PLUGIN_SOURCE = 'plugins/atria/.claude-plugin/plugin.json';
const MARKETPLACE = '.claude-plugin/marketplace.json';
const SKILLS = 'plugins/atria/skills';
// A pin is the package name followed by @<version>. A bare mention of the package (no @version) is not a pin.
const PIN_RE = /@hyphnlabs\/atria@([0-9A-Za-z.+-]*[0-9A-Za-z])/g;
const SEMVER_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const writeJson = (rel, data) => writeFileSync(join(ROOT, rel), JSON.stringify(data, null, 2) + '\n');

function markdownFiles(rel) {
  return readdirSync(join(ROOT, rel)).flatMap((name) => {
    const p = `${rel}/${name}`;
    if (statSync(join(ROOT, p)).isDirectory()) return markdownFiles(p);
    return name.endsWith('.md') ? [p] : [];
  });
}

export function cliVersion() {
  return readJson(CLI_SOURCE).version;
}

export function pluginVersion() {
  return readJson(PLUGIN_SOURCE).version;
}

/** Every pinned CLI version in the skills, as { file, line, version }. */
export function skillPins() {
  return markdownFiles(SKILLS).flatMap((file) =>
    readFileSync(join(ROOT, file), 'utf8')
      .split('\n')
      .flatMap((text, i) => [...text.matchAll(PIN_RE)].map((m) => ({ file, line: i + 1, version: m[1] }))),
  );
}

/** Returns a list of drift problems; empty when everything is in step. */
export function versionProblems() {
  const problems = [];
  const plugin = pluginVersion();
  const market = readJson(MARKETPLACE).plugins.find((p) => p.name === readJson(PLUGIN_SOURCE).name)?.version;
  if (market !== plugin) problems.push(`${MARKETPLACE} has plugin version ${market ?? 'none'}, ${PLUGIN_SOURCE} has ${plugin}`);

  const cli = cliVersion();
  const pins = skillPins();
  if (!pins.length) problems.push(`no skill in ${SKILLS} pins ${PACKAGE}@<version>`);
  for (const p of pins) {
    if (p.version !== cli) problems.push(`${p.file}:${p.line} pins ${PACKAGE}@${p.version}, ${CLI_SOURCE} has ${cli}`);
  }
  return problems;
}

function setPins(version) {
  for (const file of markdownFiles(SKILLS)) {
    const p = join(ROOT, file);
    const before = readFileSync(p, 'utf8');
    const after = before.replace(PIN_RE, `${PACKAGE}@${version}`);
    if (after !== before) writeFileSync(p, after);
  }
}

function rebuildPackages() {
  execFileSync(process.execPath, [join(ROOT, 'scripts/build-plugins.mjs')], { stdio: 'inherit' });
}

function check({ published }) {
  const problems = versionProblems();
  if (problems.length) {
    console.error(`Versions have drifted. Set them with: node scripts/version.mjs plugin|cli <version>\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  if (published) {
    const spec = `${PACKAGE}@${cliVersion()}`;
    let found = '';
    try {
      found = execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['view', spec, 'version'], { encoding: 'utf8' }).trim();
    } catch {
      // npm prints its own error (E404 for a missing version)
    }
    if (found !== cliVersion()) {
      console.error(`The skills pin ${spec}, which is not published on npm. Publish it before this reaches main (see RELEASING.md).`);
      process.exit(1);
    }
    console.log(`${spec} is published on npm.`);
  }
  console.log(`Plugin version ${pluginVersion()}; every skill pins ${PACKAGE}@${cliVersion()}.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what, value] = process.argv.slice(2);
  if (!what || what === '--check' || what === '--check-published') {
    check({ published: what === '--check-published' });
  } else if ((what === 'plugin' || what === 'cli') && value) {
    if (!SEMVER_RE.test(value)) {
      console.error(`Not a semver version: ${value}`);
      process.exit(1);
    }
    if (what === 'plugin') {
      writeJson(PLUGIN_SOURCE, { ...readJson(PLUGIN_SOURCE), version: value });
      // Rewrite only the version string so the marketplace file's hand formatting survives.
      const p = join(ROOT, MARKETPLACE);
      writeFileSync(p, readFileSync(p, 'utf8').replace(/("version":\s*")[^"]*(")/, `$1${value}$2`));
      rebuildPackages();
      console.log(`Set plugin version ${value} in ${PLUGIN_SOURCE}, ${MARKETPLACE} and rebuilt the generated packages.`);
    } else {
      writeJson(CLI_SOURCE, { ...readJson(CLI_SOURCE), version: value });
      setPins(value);
      rebuildPackages();
      const files = [...new Set(skillPins().map((p) => relative(ROOT, join(ROOT, p.file))))];
      console.log(`Set CLI version ${value} in ${CLI_SOURCE} and the pin in ${files.length} skill files, and rebuilt the generated packages.`);
      console.log('Bump the plugin version too (node scripts/version.mjs plugin <version>) so users receive the new pin.');
    }
  } else {
    console.error('Usage: node scripts/version.mjs --check | --check-published | plugin <version> | cli <version>');
    process.exit(1);
  }
}
