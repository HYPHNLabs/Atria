// Visual comparison of baseline and candidate screenshots. Pages rarely have
// identical heights after a rebuild, so we compare the overlapping region and
// report the height change separately. For Refresh (new design) this is
// informational; for Lift it gates the launch.
import { readFile, writeFile } from 'node:fs/promises';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

export type VisualResult = { path: string; width: number; match: number; heightRatio: number; diffFile: string | null };

function crop(png: PNG, w: number, h: number): Buffer {
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) png.data.copy(out, y * w * 4, y * png.width * 4, y * png.width * 4 + w * 4);
  return out;
}

export async function compareImages(oldFile: string, newFile: string, diffFile: string | null): Promise<{ match: number; heightRatio: number }> {
  const a = PNG.sync.read(await readFile(oldFile));
  const b = PNG.sync.read(await readFile(newFile));
  const w = Math.min(a.width, b.width);
  const h = Math.min(a.height, b.height);
  const diff = new PNG({ width: w, height: h });
  const changed = pixelmatch(crop(a, w, h), crop(b, w, h), diff.data, w, h, { threshold: 0.15, includeAA: false });
  if (diffFile) await writeFile(diffFile, PNG.sync.write(diff));
  const overlap = 1 - changed / (w * h);
  const heightRatio = Math.min(a.height, b.height) / Math.max(a.height, b.height);
  // A page that lost half its height has not matched, whatever the overlap says.
  return { match: Math.round(overlap * heightRatio * 1000) / 10, heightRatio: Math.round(heightRatio * 100) / 100 };
}
