// Every site Atria works on gets a workspace directory holding its manifest,
// baseline and reports, so steps can run separately and be re-run.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { MANIFEST_VERSION, Manifest } from './manifest.ts';
import { hostSlug } from './urls.ts';

export type Workspace = { root: string; manifestFile: string; baselineDir: string; screenshotsDir: string; contentDir: string; reportsDir: string };

export function workspaceFor(origin: string, base = process.env.ATRIA_HOME ?? '.atria'): Workspace {
  const root = resolve(base, hostSlug(origin));
  return {
    root,
    manifestFile: join(root, 'manifest.json'),
    baselineDir: join(root, 'baseline'),
    screenshotsDir: join(root, 'baseline', 'screenshots'),
    contentDir: join(root, 'content'),
    reportsDir: join(root, 'reports'),
  };
}

export async function writeJson(file: string, data: unknown) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + '\n');
}

export async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

export async function loadManifest(ws: Workspace, origin: string): Promise<Manifest> {
  try {
    const raw = await readJson<Record<string, unknown>>(ws.manifestFile);
    // A section written by an older engine is dropped (that step re-runs)
    // rather than failing every command.
    for (const section of [null, 'extraction', 'audit'] as const) {
      if (section && section in raw) {
        console.warn(`· manifest: "${section}" is from an older Atria version and will be regenerated`);
        delete raw[section];
      }
      const parsed = Manifest.safeParse(raw);
      if (parsed.success) return parsed.data;
    }
    return Manifest.parse(raw);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    const now = new Date().toISOString();
    return { version: MANIFEST_VERSION, origin, createdAt: now, updatedAt: now, parked: [] };
  }
}

export async function saveManifest(ws: Workspace, m: Manifest) {
  m.updatedAt = new Date().toISOString();
  await writeJson(ws.manifestFile, Manifest.parse(m));
}
