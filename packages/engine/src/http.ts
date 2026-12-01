// Polite HTTP for crawling customer sites: identifies itself, limits
// concurrency, retries transient failures, and records redirect chains
// (fetch's automatic redirect following hides them, and redirects are
// exactly what a migration must preserve).

import { robotsAllows, type RobotsRules } from './robots.ts';

export const USER_AGENT = 'AtriaBot/0.1 (+https://atria.hyphnlabs.com/bot)';

// robots.txt guard for the site being migrated. Requests to that origin for
// paths its robots.txt disallows are not sent; they come back as status 0
// with a "blocked by robots.txt" body. Other origins (the new site) are not
// affected.
let guard: { origin: string; rules: RobotsRules } | null = null;
export const guardRobots = (origin: string | null, rules?: RobotsRules) => {
  guard = origin && rules ? { origin: new URL(origin).origin, rules } : null;
};
export const ROBOTS_BLOCKED = 'blocked by robots.txt';
/** False only for a URL on the guarded site that its robots.txt disallows. */
export const allowedByRobots = (url: string) => {
  if (!guard) return true;
  const u = new URL(url);
  return u.origin !== guard.origin || robotsAllows(guard.rules, u.pathname + u.search);
};

export type Hop = { url: string; status: number; location: string | null };
export type FetchResult = {
  url: string; // final URL after redirects
  status: number; // final status
  chain: Hop[]; // every hop, including the final response
  headers: Record<string, string>;
  body: string;
  ms: number;
};

// The fetch used for every request. The hosted audit service swaps in one
// that refuses private networks and caps response sizes; the CLI keeps the
// platform fetch.
type FetchFn = (url: string, init: RequestInit) => Promise<Response>;
let fetchImpl: FetchFn = (url, init) => fetch(url, init);
export const setFetch = (fn: FetchFn | null) => {
  fetchImpl = fn ?? ((url, init) => fetch(url, init));
};

let active = 0;
const queue: (() => void)[] = [];
let limit = 4;
export const setConcurrency = (n: number) => {
  limit = Math.max(1, n);
};

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= limit) await new Promise<void>((r) => queue.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function get(
  url: string,
  opts: { maxRedirects?: number; timeoutMs?: number; retries?: number; accept?: string } = {},
): Promise<FetchResult> {
  const { maxRedirects = 10, timeoutMs = 20000, retries = 2, accept = '*/*' } = opts;
  return slot(async () => {
    const started = Date.now();
    const chain: Hop[] = [];
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const target = new URL(current);
      if (guard && target.origin === guard.origin && !robotsAllows(guard.rules, target.pathname + target.search)) {
        chain.push({ url: current, status: 0, location: null });
        return { url: current, status: 0, chain, headers: {}, body: ROBOTS_BLOCKED, ms: Date.now() - started };
      }
      let res: Response | undefined;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          res = await fetchImpl(current, {
            redirect: 'manual',
            headers: { 'user-agent': USER_AGENT, accept },
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (res.status === 429 || res.status >= 500) {
            if (attempt < retries) {
              await sleep(500 * 2 ** attempt);
              continue;
            }
          }
          break;
        } catch (err) {
          if (attempt === retries) {
            chain.push({ url: current, status: 0, location: null });
            return { url: current, status: 0, chain, headers: {}, body: String(err), ms: Date.now() - started };
          }
          await sleep(500 * 2 ** attempt);
        }
      }
      const r = res!;
      const location = r.headers.get('location');
      chain.push({ url: current, status: r.status, location });
      if (r.status >= 300 && r.status < 400 && location) {
        await r.body?.cancel();
        current = new URL(location, current).toString();
        continue;
      }
      const headers = Object.fromEntries(r.headers.entries());
      const type = headers['content-type'] ?? '';
      const body = /text|json|xml|javascript/.test(type) || !type ? await r.text() : (await r.body?.cancel(), '');
      return { url: current, status: r.status, chain, headers, body, ms: Date.now() - started };
    }
    return { url: current, status: 310, chain, headers: {}, body: 'too many redirects', ms: Date.now() - started };
  });
}

export async function getJson<T = unknown>(url: string): Promise<{ status: number; data: T | null; headers: Record<string, string> }> {
  const r = await get(url, { accept: 'application/json' });
  if (r.status !== 200) return { status: r.status, data: null, headers: r.headers };
  try {
    return { status: r.status, data: JSON.parse(r.body) as T, headers: r.headers };
  } catch {
    return { status: r.status, data: null, headers: r.headers };
  }
}

export async function pool<T, R>(items: T[], fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  return Promise.all(items.map((item, i) => fn(item, i)));
}
