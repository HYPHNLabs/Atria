// The plugin launcher (plugins/atria/bin/atria.mjs) against local builds via
// ATRIA_CLI, so no npm download happens. Checks arguments, output and exit
// codes pass through, and that the bundled package runs when it is built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const LAUNCHER = resolve(ROOT, 'plugins/atria/bin/atria.mjs');
const SOURCE_CLI = resolve(ROOT, 'packages/engine/src/cli.ts');
const PKG = resolve(import.meta.dirname, '..');

function run(cli, ...args) {
  return new Promise((done) =>
    execFile(process.execPath, [LAUNCHER, ...args], { env: { ...process.env, ATRIA_CLI: cli } }, (err, out, errOut) =>
      done({ code: err ? (err.code ?? 1) : 0, out, err: errOut }),
    ),
  );
}

test('passes arguments and output through to a source checkout', async () => {
  const r = await run(SOURCE_CLI, '--version');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), 'source');
});

test('passes the exit code through', async () => {
  const r = await run(SOURCE_CLI, 'no-such-command');
  assert.equal(r.code, 1);
  assert.match(r.out, /Usage: atria/);
});

test('explains a missing override', async () => {
  const r = await run(resolve(PKG, 'does-not-exist.mjs'), '--help');
  assert.equal(r.code, 127);
  assert.match(r.err, /ATRIA_CLI points to .*does not exist/);
});

test('runs the bundled package folder', { skip: !existsSync(resolve(PKG, 'dist/atria.mjs')) && 'run pnpm bundle first' }, async () => {
  const { version } = JSON.parse(await (await import('node:fs/promises')).readFile(resolve(PKG, 'package.json'), 'utf8'));
  const r = await run(PKG, '--version');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), version);
});
