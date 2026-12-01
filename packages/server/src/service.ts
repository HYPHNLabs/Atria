// The audit service: takes a URL, checks it, applies rate limits, queues it,
// runs the engine's read-only audit one site at a time, and keeps the result
// for the retention period. Shared by the MCP tools and the website API.
import { EventEmitter } from 'node:events';
import { auditPage, get, guardRobots, originOf, robotsAllows, robotsRules, runAudit, setConcurrency, setFetch, type Audit } from '@atria/engine';
import type { Config } from './config.ts';
import { AuditLimitError, createJobFetch, type JobFetch } from './fetch.ts';
import type { Log } from './log.ts';
import { QueueFullError, SerialQueue } from './queue.ts';
import { RateLimiter, takeAll } from './ratelimit.ts';
import { assertPublicUrl, BlockedTargetError } from './ssrf.ts';
import { AuditStore, type AuditRecord, type Source } from './store.ts';
import { checklist, summarise } from './summary.ts';

export class ServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSec?: number;
  constructor(code: string, status: number, message: string, retryAfterSec?: number) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

export type AuditView = {
  id: string;
  site: string;
  status: AuditRecord['status'];
  /** Place in the queue: 0 while running, 1 = next. Null once finished. */
  position: number | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string;
  reportUrl: string | null;
  summary: AuditRecord['summary'];
  error: AuditRecord['error'];
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type ServiceDeps = { audit?: (origin: string) => Promise<Audit> };

export class AuditService {
  readonly store: AuditStore;
  readonly queue: SerialQueue;
  private events = new EventEmitter();
  private limits: Record<'web' | 'mcp' | 'global' | 'reads', RateLimiter>;
  private timers: NodeJS.Timeout[] = [];
  private jobFetch: JobFetch | null = null;

  readonly config: Config;
  private log: Log;
  private deps: ServiceDeps;

  constructor(config: Config, log: Log, deps: ServiceDeps = {}) {
    this.config = config;
    this.log = log;
    this.deps = deps;
    this.store = new AuditStore(config.dataDir, config.retentionDays * DAY);
    this.queue = new SerialQueue((id) => this.run(id), config.queueMax, (id, err) => log('audit.worker_error', { id, error: String(err).slice(0, 200) }));
    this.events.setMaxListeners(0);
    // From here on every engine request goes through the running job's
    // guarded fetch. Outside a job there is nothing to fetch, so it refuses.
    setFetch((url, init) => (this.jobFetch ? this.jobFetch(url, init) : Promise.reject(new AuditLimitError('no audit is running'))));
    this.limits = {
      web: new RateLimiter(config.limits.webPerIpPerHour, HOUR),
      mcp: new RateLimiter(config.limits.mcpPerIpPerHour, HOUR),
      global: new RateLimiter(config.limits.globalPerDay, DAY),
      reads: new RateLimiter(config.limits.readsPerIpPerMinute, 60_000),
    };
  }

  async init(): Promise<void> {
    await this.store.init();
    const sweep = async () => {
      const removed = await this.store.sweep().catch(() => 0);
      if (removed) this.log('retention.sweep', { removed });
      for (const l of Object.values(this.limits)) l.sweep();
    };
    this.timers.push(setInterval(sweep, HOUR).unref());
  }

  close(): void {
    for (const t of this.timers) clearInterval(t);
  }

  /** Read limit for polling and report views. */
  allowRead(ip: string): void {
    const r = this.limits.reads.take(ip);
    if (!r.ok) throw new ServiceError('rate_limited', 429, 'Too many requests. Slow down and try again shortly.', r.retryAfterSec);
  }

  /** Validates the URL, reuses a recent audit of the same site, else rate-limits and queues a new one. */
  async request(input: string, source: Source, ip: string): Promise<{ record: AuditRecord; reused: boolean }> {
    const site = await this.normalise(input);
    const reusable = this.config.reuseHours > 0 ? this.store.findReusable(site, this.config.reuseHours * HOUR) : null;
    if (reusable) return { record: reusable, reused: true };

    const perIp = source === 'web' ? this.limits.web : this.limits.mcp;
    const taken = takeAll([
      [perIp, ip],
      [this.limits.global, 'global'],
    ]);
    if (!taken.ok)
      throw new ServiceError('rate_limited', 429, `Audit limit reached. Try again in ${Math.ceil(taken.retryAfterSec / 60)} minutes.`, taken.retryAfterSec);
    if (this.queue.length >= this.config.queueMax) {
      perIp.refund(ip);
      this.limits.global.refund('global');
      throw new ServiceError('queue_full', 503, new QueueFullError().message, 120);
    }
    const record = await this.store.create(site, source);
    this.queue.enqueue(record.id);
    this.log('audit.queued', { id: record.id, site: new URL(site).host, source, queue: this.queue.length });
    return { record, reused: false };
  }

  view(rec: AuditRecord): AuditView {
    return {
      id: rec.id,
      site: rec.site,
      status: rec.status,
      position: this.queue.position(rec.id),
      createdAt: rec.createdAt,
      finishedAt: rec.finishedAt,
      expiresAt: new Date(Date.parse(rec.createdAt) + this.config.retentionDays * DAY).toISOString(),
      reportUrl: rec.status === 'done' ? this.reportUrl(rec.id) : null,
      summary: rec.summary,
      error: rec.error,
    };
  }

  reportUrl(id: string): string {
    return `${this.config.publicBaseUrl}/r/${id}`;
  }

  /** Resolves with the record once it is done or failed, or after `ms` with whatever state it is in. */
  waitFor(id: string, ms: number): Promise<AuditRecord | null> {
    const rec = this.store.get(id);
    if (!rec || rec.status === 'done' || rec.status === 'failed' || ms <= 0) return Promise.resolve(rec);
    return new Promise((resolve) => {
      const done = (settled: string) => {
        if (settled !== id) return;
        clearTimeout(timer);
        this.events.off('settled', done);
        resolve(this.store.get(id));
      };
      const timer = setTimeout(() => {
        this.events.off('settled', done);
        resolve(this.store.get(id));
      }, ms);
      this.events.on('settled', done);
    });
  }

  private async normalise(input: string): Promise<string> {
    const raw = String(input ?? '').trim();
    if (!raw || raw.length > 2048) throw new ServiceError('invalid_url', 400, 'Give the address of a website, for example https://example.com.');
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw) && !/^[^:/]+:\d/.test(raw))
      throw new ServiceError('blocked_target', 400, 'Only http and https URLs can be audited.');
    let site: string;
    try {
      site = originOf(raw);
    } catch {
      throw new ServiceError('invalid_url', 400, 'That is not a valid website address.');
    }
    try {
      await assertPublicUrl(site + '/', { allowPrivate: this.config.allowPrivateTargets });
    } catch (err) {
      if (err instanceof BlockedTargetError) throw new ServiceError('blocked_target', 400, err.message);
      throw err;
    }
    return site;
  }

  private async run(id: string): Promise<void> {
    const rec = this.store.get(id)!;
    const started = Date.now();
    await this.store.update(id, { status: 'running', startedAt: new Date().toISOString() });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.audit.timeoutMs);
    const jobFetch = createJobFetch({
      allowPrivate: this.config.allowPrivateTargets,
      maxRequests: this.config.audit.maxRequests,
      maxResponseBytes: this.config.audit.maxResponseBytes,
      requestTimeoutMs: this.config.audit.requestTimeoutMs,
      signal: controller.signal,
    });
    const timedOut = new Promise<never>((_, reject) =>
      controller.signal.addEventListener('abort', () => reject(new ServiceError('timeout', 504, `The audit took longer than ${Math.round(this.config.audit.timeoutMs / 1000)} seconds and was stopped.`))),
    );
    timedOut.catch(() => {});
    this.jobFetch = jobFetch;
    setConcurrency(this.config.audit.concurrency);
    const work = this.audit(rec.site);
    work.catch(() => {});
    try {
      const audit = await Promise.race([work, timedOut]);
      const html = auditPage(audit, { showEstimate: false }).replace('<head>', '<head><meta name="robots" content="noindex, nofollow">');
      await this.store.saveReport(id, html);
      await this.store.update(id, { status: 'done', finishedAt: new Date().toISOString(), summary: summarise(audit), checklist: checklist(audit) });
      this.log('audit.done', { id, site: new URL(rec.site).host, ms: Date.now() - started, requests: jobFetch.requests() });
    } catch (err) {
      const error = describeError(err);
      await this.store.update(id, { status: 'failed', finishedAt: new Date().toISOString(), error });
      this.log('audit.failed', { id, site: new URL(rec.site).host, ms: Date.now() - started, requests: jobFetch.requests(), code: error.code });
    } finally {
      clearTimeout(timer);
      // A stopped audit refuses every further request; let it unwind before
      // the next job starts so the two never share a fetch or robots rules.
      controller.abort();
      await Promise.race([work.then(() => {}, () => {}), new Promise((r) => setTimeout(r, 30_000).unref())]);
      this.jobFetch = null;
      guardRobots(null);
      this.events.emit('settled', id);
    }
  }

  /** robots.txt first (a site that asks crawlers to stay away is not audited), then the engine's audit. */
  private async audit(site: string): Promise<Audit> {
    if (this.deps.audit) return this.deps.audit(site);
    const root = new URL(site).origin;
    const res = await get(root + '/robots.txt', { accept: 'text/plain', retries: 1 });
    if (res.status === 200) {
      const rules = robotsRules(res.body);
      const home = new URL(site).pathname.replace(/\/$/, '') + '/';
      if (!robotsAllows(rules, home)) throw new ServiceError('robots_disallowed', 422, `robots.txt on ${new URL(res.url).host} asks crawlers not to read this site, so Atria will not audit it. The site owner can run the open-source CLI locally instead.`);
      guardRobots(new URL(res.url).origin, rules);
    } else guardRobots(null);
    return runAudit(site);
  }
}

function describeError(err: unknown): { code: string; message: string } {
  if (err instanceof ServiceError) return { code: err.code, message: err.message };
  const text = err instanceof Error ? err.message : String(err);
  if (/BlockedTargetError|EBLOCKEDTARGET/.test(text)) return { code: 'blocked_target', message: 'The site redirected to a private or reserved network address, so the audit stopped.' };
  if (/^Could not reach/.test(text)) return { code: 'unreachable', message: 'Could not reach the site. Check the address and that the site is online.' };
  return { code: 'audit_failed', message: 'The audit could not finish on this site.' };
}
