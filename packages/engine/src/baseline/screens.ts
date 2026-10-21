// Full-page screenshots at three widths, taken after scrolling to the bottom
// so lazy-loaded images and scroll-triggered animations have fired (the
// failure the r/astrojs thread called out: screenshots miss content that
// only appears on scroll).
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { USER_AGENT } from '../http.ts';
import { fileKey } from '../urls.ts';

export const WIDTHS = [390, 768, 1440] as const;
const MAX_HEIGHT = 8000;

async function settle(page: Page) {
  await page.evaluate(async () => {
    const step = Math.max(200, Math.floor(window.innerHeight * 0.8));
    for (let y = 0; y < document.body.scrollHeight && y < 20000; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  // Freeze motion so two captures of the same page compare equal.
  await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready);
}

export const shotFile = (dir: string, path: string, width: number) => join(dir, `${fileKey(path)}@${width}.png`);

export async function captureScreenshots(origin: string, paths: string[], dir: string, log: (s: string) => void, concurrency = 3) {
  await mkdir(dir, { recursive: true });
  // Loaded on demand: audits never need a browser.
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  try {
    const queue = [...paths];
    let n = 0;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        const context = await browser.newContext({ userAgent: USER_AGENT, reducedMotion: 'reduce', deviceScaleFactor: 1 });
        const page = await context.newPage();
        for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
          for (const width of WIDTHS) {
            try {
              await page.setViewportSize({ width, height: 900 });
              await page.goto(origin + path, { waitUntil: 'load', timeout: 30000 });
              await settle(page);
              const height = Math.min(MAX_HEIGHT, await page.evaluate(() => document.documentElement.scrollHeight));
              await page.screenshot({ path: shotFile(dir, path, width), clip: { x: 0, y: 0, width, height }, fullPage: true });
            } catch (err) {
              log(`  screenshot failed ${path} @${width}: ${(err as Error).message.split('\n')[0]}`);
            }
          }
          if (++n % 5 === 0) log(`  screenshots ${n}/${paths.length}`);
        }
        await context.close();
      }),
    );
  } finally {
    await browser.close();
  }
}
