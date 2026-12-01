// Audit records on disk: DATA_DIR/audits/<id>/{meta.json, report.html}.
// Records hold the audited site and its results, never the visitor's IP or
// Turnstile token. Anything older than the retention period is deleted.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Checklist, Summary } from './summary.ts';

export type Status = 'queued' | 'running' | 'done' | 'failed';
export type Source = 'web' | 'mcp';

export type AuditRecord = {
  id: string;
  site: string;
  source: Source;
  status: Status;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: { code: string; message: string } | null;
  summary: Summary | null;
  checklist: Checklist | null;
};

const ID = /^[A-Za-z0-9_-]{22}$/;
export const isAuditId = (id: string) => ID.test(id);
export const newAuditId = () => randomBytes(16).toString('base64url');

export class AuditStore {
  private records = new Map<string, AuditRecord>();
  private dir: string;

  private retentionMs: number;
  private now: () => number;

  constructor(dataDir: string, retentionMs: number, now: () => number = Date.now) {
    this.retentionMs = retentionMs;
    this.now = now;
    this.dir = join(dataDir, 'audits');
  }

  /** Loads existing records. Jobs a restart interrupted are marked failed. */
  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    for (const id of await readdir(this.dir)) {
      if (!isAuditId(id)) continue;
      try {
        const rec = JSON.parse(await readFile(join(this.dir, id, 'meta.json'), 'utf8')) as AuditRecord;
        if (rec.status === 'queued' || rec.status === 'running') {
          Object.assign(rec, { status: 'failed', finishedAt: new Date(this.now()).toISOString(), error: { code: 'interrupted', message: 'The service restarted before this audit finished. Please run it again.' } });
          await this.write(rec);
        }
        this.records.set(id, rec);
      } catch {
        await rm(join(this.dir, id), { recursive: true, force: true });
      }
    }
    await this.sweep();
  }

  get(id: string): AuditRecord | null {
    return isAuditId(id) ? (this.records.get(id) ?? null) : null;
  }

  /** The newest record for a site that is still in progress, or finished within `maxAgeMs`. */
  findReusable(site: string, maxAgeMs: number): AuditRecord | null {
    let best: AuditRecord | null = null;
    for (const r of this.records.values()) {
      if (r.site !== site || r.status === 'failed') continue;
      if (r.status === 'done' && this.now() - Date.parse(r.finishedAt!) > maxAgeMs) continue;
      if (!best || r.createdAt > best.createdAt) best = r;
    }
    return best;
  }

  async create(site: string, source: Source): Promise<AuditRecord> {
    const rec: AuditRecord = { id: newAuditId(), site, source, status: 'queued', createdAt: new Date(this.now()).toISOString(), startedAt: null, finishedAt: null, error: null, summary: null, checklist: null };
    await mkdir(join(this.dir, rec.id), { recursive: true, mode: 0o700 });
    await this.write(rec);
    return rec;
  }

  async update(id: string, patch: Partial<AuditRecord>): Promise<AuditRecord> {
    const rec = this.records.get(id);
    if (!rec) throw new Error(`unknown audit ${id}`);
    Object.assign(rec, patch);
    await this.write(rec);
    return rec;
  }

  async saveReport(id: string, html: string): Promise<void> {
    await atomicWrite(join(this.dir, id, 'report.html'), html);
  }

  async readReport(id: string): Promise<string | null> {
    if (!this.get(id)) return null;
    try {
      return await readFile(join(this.dir, id, 'report.html'), 'utf8');
    } catch {
      return null;
    }
  }

  /** Deletes every record (and its report) older than the retention period. Returns how many went. */
  async sweep(): Promise<number> {
    let removed = 0;
    const cutoff = this.now() - this.retentionMs;
    for (const [id, r] of this.records) {
      if (r.status === 'queued' || r.status === 'running') continue;
      if (Date.parse(r.createdAt) < cutoff) {
        await rm(join(this.dir, id), { recursive: true, force: true });
        this.records.delete(id);
        removed++;
      }
    }
    // Directories with no record (a crash mid-create) go once they are old enough.
    for (const id of await readdir(this.dir).catch(() => [] as string[])) {
      if (this.records.has(id)) continue;
      const s = await stat(join(this.dir, id)).catch(() => null);
      if (s && s.mtimeMs < cutoff) await rm(join(this.dir, id), { recursive: true, force: true });
    }
    return removed;
  }

  get size(): number {
    return this.records.size;
  }

  private async write(rec: AuditRecord): Promise<void> {
    this.records.set(rec.id, rec);
    await atomicWrite(join(this.dir, rec.id, 'meta.json'), JSON.stringify(rec, null, 2));
  }
}

async function atomicWrite(path: string, data: string): Promise<void> {
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, path);
}
