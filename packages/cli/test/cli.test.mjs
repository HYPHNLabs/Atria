// The CLI the skills run with `npx -y @hyphnlabs/atria@<version>`: checks arguments, output and exit codes
// pass through, against the source checkout and (once `pnpm bundle` has run) the bundled package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
const SOURCE_CLI = resolve(ROOT, 'packages/engine/src/cli.ts');
const PKG = resolve(import.meta.dirname, '..');
const BUNDLE = resolve(PKG, 'dist/atria.mjs');

function run(cli, ...args) {
  return new Promise((done) =>
    execFile(process.execPath, [cli, ...args], (err, out, errOut) => done({ code: err ? (err.code ?? 1) : 0, out, err: errOut })),
  );
}

test('the source CLI prints its version', async () => {
  const r = await run(SOURCE_CLI, '--version');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), 'source');
});

test('an unknown command exits 1 with usage', async () => {
  const r = await run(SOURCE_CLI, 'no-such-command');
  assert.equal(r.code, 1);
  assert.match(r.out, /Usage: atria/);
});

test('the bundled package reports the package version', { skip: !existsSync(BUNDLE) && 'run pnpm bundle first' }, async () => {
  const { version, bin } = JSON.parse(readFileSync(resolve(PKG, 'package.json'), 'utf8'));
  assert.equal(resolve(PKG, bin.atria), BUNDLE);
  const r = await run(BUNDLE, '--version');
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out.trim(), version);
});
