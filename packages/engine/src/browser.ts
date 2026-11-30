// Headless Chromium for the steps that look at pages (look, look-compare,
// screenshots). Playwright is not bundled into the plugin's CLI (it is large
// and ships a browser), so an installed plugin loads it from a one-time
// runtime folder: $ATRIA_RUNTIME, default ~/.atria/runtime.
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser } from 'playwright';

export const PLAYWRIGHT_VERSION = '1.64.1';
export const runtimeDir = () => process.env.ATRIA_RUNTIME ?? join(homedir(), '.atria', 'runtime');
export const browserSetup = () => {
  const dir = runtimeDir();
  return `npm install --prefix "${dir}" playwright@${PLAYWRIGHT_VERSION} && "${join(dir, 'node_modules', '.bin', 'playwright')}" install chromium`;
};
const missing = () =>
  new Error(`This step needs a headless browser (Playwright + Chromium, about 150 MB), which is not installed yet. One-time setup, then run the step again:\n  ${browserSetup()}`);

type PlaywrightModule = typeof import('playwright');

async function loadPlaywright(): Promise<PlaywrightModule> {
  try {
    return await import('playwright');
  } catch {
    // Not next to the CLI: try the runtime folder.
  }
  try {
    const req = createRequire(join(runtimeDir(), 'package.json'));
    const mod = (await import(pathToFileURL(req.resolve('playwright')).href)) as PlaywrightModule & { default?: PlaywrightModule };
    return mod.chromium ? mod : mod.default!;
  } catch {
    throw missing();
  }
}

export async function launchBrowser(): Promise<Browser> {
  const { chromium } = await loadPlaywright();
  try {
    return await chromium.launch();
  } catch (err) {
    // Playwright is there but its Chromium download is not.
    if (/Executable doesn't exist|install/i.test((err as Error).message)) throw missing();
    throw err;
  }
}
