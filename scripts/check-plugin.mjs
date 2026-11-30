#!/usr/bin/env node
// Checks plugins/atria against the Claude plugin directory's rules for plugins from organisations that are
// not Verified, so a submission isn't refused for something CI could have caught. `claude plugin validate
// --strict` runs only part of what the directory checks; this covers the file and allowed-tools rules.
//
//   node scripts/check-plugin.mjs [plugin-dir]   default: plugins/atria
//
// Rules: only Markdown, text, JSON, YAML and PNG/JPEG/GIF/WebP/ICO images, plus plain SVG up to 256 KiB;
// no bin/ folder; no file starting with #!; no package-manager, hook, MCP or agent-instruction files;
// UTF-8 text without NUL bytes; allowed-tools limited to Read, Grep, Glob and LS; icon at .claude-plugin/icon.png.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, process.argv[2] ?? 'plugins/atria');

const TEXT = new Set(['.md', '.txt', '.json', '.yaml', '.yml']);
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico']);
const TEXT_NAMES = new Set(['LICENSE', 'NOTICE', 'README', '.gitignore']);
const FORBIDDEN_NAMES = new Set([
  'claude.md', 'claude.local.md', 'agents.md', 'hooks.json', '.mcp.json', '.lsp.json', 'monitors.json',
  'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'bun.lockb',
  'requirements.txt', 'pyproject.toml', 'cargo.toml', 'go.mod', 'gemfile', 'composer.json', 'cmakelists.txt',
  'taskfile.yml', 'compose.yaml', 'compose.yml', 'docker-compose.yml', 'makefile',
]);
const FORBIDDEN_DIRS = new Set(['bin', 'node_modules', 'hooks', '.vscode']);
const ALLOWED_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS']);
const SVG_BANNED = /<script|<style|<animate|<set[\s>]|<foreignObject|<image|<a[\s>]|href=|<!DOCTYPE|<\?xml-stylesheet|url\(\s*['"]?(?:https?:|data:)/i;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? [{ dir: p }, ...walk(p)] : [{ file: p }];
  });
}

const problems = [];
const fail = (p, msg) => problems.push(`${relative(ROOT, p)}: ${msg}`);

for (const entry of walk(DIR)) {
  if (entry.dir) {
    if (FORBIDDEN_DIRS.has(basename(entry.dir))) fail(entry.dir, 'folder not accepted from unverified organisations');
    continue;
  }
  const p = entry.file;
  const name = basename(p);
  const ext = extname(name).toLowerCase();
  const buf = readFileSync(p);
  if (FORBIDDEN_NAMES.has(name.toLowerCase())) fail(p, 'file type not accepted from unverified organisations');
  if (buf.subarray(0, 2).toString() === '#!') fail(p, 'starts with #!');

  if (IMAGE.has(ext)) continue;
  if (ext === '.svg') {
    if (buf.length > 256 * 1024) fail(p, 'SVG over 256 KiB');
    if (SVG_BANNED.test(buf.toString('utf8'))) fail(p, 'SVG must only draw (no script, style, animation, link, embedded image or doctype)');
    continue;
  }
  if (!TEXT.has(ext) && !TEXT_NAMES.has(name)) {
    fail(p, `file type "${ext || name}" not accepted from unverified organisations`);
    continue;
  }
  if (buf.includes(0)) fail(p, 'contains NUL bytes');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    fail(p, 'not valid UTF-8');
  }
  const text = buf.toString('utf8');

  // allowed-tools in skill/command/agent frontmatter, and allowedTools anywhere in JSON.
  const front = ext === '.md' ? text.match(/^---\n([\s\S]*?)\n---/)?.[1] : undefined;
  const lists = [];
  if (front) for (const m of front.matchAll(/^(?:allowed-tools|allowedTools|tools):\s*(.*)$/gm)) lists.push(m[1]);
  if (ext === '.json') for (const m of text.matchAll(/"allowed(?:-t|T)ools"\s*:\s*(\[[^\]]*\]|"[^"]*")/g)) lists.push(m[1]);
  for (const list of lists) {
    const tools = list.replace(/^\[|\]$/g, '').split(',').map((t) => t.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    for (const tool of tools) if (!ALLOWED_TOOLS.has(tool)) fail(p, `allowed-tools entry "${tool}" (only ${[...ALLOWED_TOOLS].join(', ')} are accepted)`);
  }
}

const manifest = JSON.parse(readFileSync(join(DIR, '.claude-plugin/plugin.json'), 'utf8'));
if (manifest.icon !== './.claude-plugin/icon.png') fail(join(DIR, '.claude-plugin/plugin.json'), 'icon must be ./.claude-plugin/icon.png');

if (problems.length) {
  console.error(`${relative(ROOT, DIR)} would be refused by the Claude plugin directory:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`${relative(ROOT, DIR)} passes the plugin directory file and allowed-tools checks.`);
