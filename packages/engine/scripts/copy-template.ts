// Ships the Astro site template inside the plugin, next to the bundled CLI
// (plugins/atria/bin/template), because an installed plugin has no access
// to packages/template. Run by `pnpm bundle` after esbuild.
import { cp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const from = resolve(here, '../../template');
const to = resolve(here, '../../../plugins/atria/bin/template');
await rm(to, { recursive: true, force: true });
await cp(from, to, { recursive: true, filter: (src) => !/(^|\/)(node_modules|dist|\.astro|\.wrangler)(\/|$)/.test(src.slice(from.length)) });
console.log(`template → ${to}`);
