#!/usr/bin/env node
// Atria launcher. The plugin ships only this small file; the Atria CLI itself is
// the npm package @hyphnlabs/atria, run at the exact version below through npx.
// The first run downloads it (about 800 kB) and needs internet; later runs use
// npm's cache.
//
// Developer override: ATRIA_CLI runs a local build instead of npm.
//   ATRIA_CLI=/path/to/packages/engine/src/cli.ts     a source checkout
//   ATRIA_CLI=/path/to/packages/cli                   a built package folder
//   ATRIA_CLI=/path/to/hyphnlabs-atria-0.1.0.tgz      a packed tarball (npm pack)
//
// Arguments, output and the exit code pass straight through.
// Kept to old syntax on purpose, so an old Node still gets the version message.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const VERSION = '0.1.0'; // kept in step with the plugin by scripts/version.mjs
const PACKAGE = '@hyphnlabs/atria';
const MIN_NODE = 22;

function fail(msg) {
  process.stderr.write('atria: ' + msg + '\n');
  process.exit(127);
}

const major = Number(process.versions.node.split('.')[0]);
if (major < MIN_NODE) {
  fail('Atria needs Node.js ' + MIN_NODE + ' or newer; this is Node ' + process.versions.node + '. Install a current Node.js from https://nodejs.org and try again.');
}

const args = process.argv.slice(2);
const win = process.platform === 'win32';
const override = process.env.ATRIA_CLI;

let cmd;
let cmdArgs;
let viaNpx = true;
if (override) {
  const target = resolve(override);
  if (!existsSync(target)) fail('ATRIA_CLI points to ' + target + ', which does not exist.');
  if (/\.(tgz|tar\.gz)$/.test(target)) {
    // A packed tarball: let npx install it like the published package.
    cmd = win ? 'npx.cmd' : 'npx';
    cmdArgs = ['-y', '--package=' + target, '--', 'atria'].concat(args);
  } else {
    let file = target;
    if (statSync(target).isDirectory()) {
      const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
      const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin && pkg.bin.atria;
      if (!bin) fail('ATRIA_CLI folder ' + target + ' has no "atria" bin in package.json.');
      file = join(target, bin);
      if (!existsSync(file)) fail(file + ' is missing. Build it first: pnpm bundle');
    }
    cmd = process.execPath;
    cmdArgs = [file].concat(args);
    viaNpx = false;
  }
} else {
  cmd = win ? 'npx.cmd' : 'npx';
  cmdArgs = ['-y', '--package=' + PACKAGE + '@' + VERSION, '--', 'atria'].concat(args);
}

// stdout passes through untouched. stderr is copied through as it arrives and
// also watched, so an npm download failure can be explained in plain words.
const child = spawn(cmd, cmdArgs, { stdio: ['inherit', 'inherit', viaNpx ? 'pipe' : 'inherit'], shell: win && viaNpx });
let tail = '';
if (child.stderr) {
  child.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    tail = (tail + chunk.toString()).slice(-4000);
  });
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));

child.on('error', (err) => {
  if (err.code === 'ENOENT') fail('could not find ' + cmd + '. It comes with Node.js ' + MIN_NODE + '+; install Node.js from https://nodejs.org and try again.');
  fail(err.message);
});

child.on('close', (code, signal) => {
  if (code && viaNpx && /npm (error|ERR!)/.test(tail)) {
    const spec = override ? resolve(override) : PACKAGE + '@' + VERSION;
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|network|offline/i.test(tail)) {
      process.stderr.write('\natria: could not download the Atria CLI (' + spec + '). The first run needs internet access to the npm registry; check your connection or proxy and try again.\n');
    } else if (/E404|404 Not Found/.test(tail)) {
      process.stderr.write('\natria: ' + spec + ' was not found on the npm registry. Update the Atria plugin, or set ATRIA_CLI to a local build.\n');
    } else {
      process.stderr.write('\natria: npx could not start the Atria CLI (' + spec + '). See the npm error above.\n');
    }
  }
  if (signal) process.kill(process.pid, signal);
  process.exit(code == null ? 1 : code);
});
