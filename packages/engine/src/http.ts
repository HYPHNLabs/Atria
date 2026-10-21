// Polite HTTP for crawling customer sites: identifies itself, limits
// concurrency, retries transient failures, and records redirect chains
// (fetch's automatic redirect following hides them, and redirects are
// exactly what a migration must preserve).

export const USER_AGENT = 'AtriaBot/0.1 (+https://atria.hyphnlabs.com/bot)';

export type Hop = { url: string; status: number; location: string | null };
export type FetchResult = {
  url: string; // final URL after redirects
  status: number; // final status
  chain: Hop[]; // every hop, including the final response
  headers: Record<string, string>;
  body: string;
  ms: number;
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
      let res: Response | undefined;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          res = await fetch(current, {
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
