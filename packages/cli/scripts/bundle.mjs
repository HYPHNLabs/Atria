// Builds the publishable @hyphnlabs/atria package from packages/engine:
//   dist/atria.mjs      the engine CLI as one ESM file with no runtime dependencies
//   dist/template/      the Astro site template the build step copies from
//   LICENSE, NOTICE     copied from the repository root
// Playwright stays external: the look and verify screenshots load it from a
// one-time runtime folder (see packages/engine/src/browser.ts).
import { build } from 'esbuild';
import { chmod, cp, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(PKG, '../..');
const DIST = join(PKG, 'dist');
const { version } = JSON.parse(await readFile(join(PKG, 'package.json'), 'utf8'));

await rm(DIST, { recursive: true, force: true });
await build({
  entryPoints: [join(ROOT, 'packages/engine/src/cli.ts')],
  outfile: join(DIST, 'atria.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['playwright'],
  minify: true,
  legalComments: 'none',
  define: { __ATRIA_VERSION__: JSON.stringify(version) },
  banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" },
});
await chmod(join(DIST, 'atria.mjs'), 0o755);

// npm never packs files named .gitignore, so the template's ships as `gitignore`
// and the build step restores the dot (packages/engine/src/build/index.ts).
const from = join(ROOT, 'packages/template');
const to = join(DIST, 'template');
await cp(from, to, { recursive: true, filter: (src) => !/(^|\/)(node_modules|dist|\.astro|\.wrangler)(\/|$)/.test(src.slice(from.length)) });
await rename(join(to, '.gitignore'), join(to, 'gitignore'));

for (const f of ['LICENSE', 'NOTICE']) await cp(join(ROOT, f), join(PKG, f));
console.log(`@hyphnlabs/atria ${version} → ${DIST}`);
