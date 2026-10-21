// URL helpers shared by every step. Paths are the identity of a page across
// old and new sites, so they are normalised the same way everywhere.

/** Site root: origin plus the install path for WordPress in a subfolder (example.com/blog). */
export function originOf(input: string): string {
  const u = new URL(/^https?:\/\//.test(input) ? input : `https://${input}`);
  const base = u.pathname.replace(/\/+$/, '');
  return u.origin + (base && !/\.[a-z0-9]+$/i.test(base) ? base : '');
}

export function hostSlug(origin: string): string {
  const u = new URL(origin);
  return (u.host + u.pathname.replace(/\/$/, '')).replace(/[^a-z0-9.-]/gi, '_');
}

/** Path plus query (minus tracking params), no fragment. */
export function pathOf(url: string, base?: string): string {
  const u = new URL(url, base);
  for (const p of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_|ref$|_ga)/.test(p)) u.searchParams.delete(p);
  const q = u.searchParams.toString();
  return decodeURI(u.pathname) + (q ? `?${q}` : '');
}

export function sameSite(url: string, origin: string): boolean {
  try {
    const a = new URL(url, origin);
    const b = new URL(origin);
    return a.host.replace(/^www\./, '') === b.host.replace(/^www\./, '');
  } catch {
    return false;
  }
}

/** Rewrites a URL on one origin to the same path on another (old → new). */
export function rehost(url: string, from: string, to: string): string {
  if (!sameSite(url, from)) return url;
  const u = new URL(url, from);
  return new URL(u.pathname + u.search + u.hash, to).toString();
}

export function fileKey(path: string): string {
  const clean = path.replace(/^\/|\/$/g, '').replace(/[^a-z0-9._-]+/gi, '__');
  return clean || 'home';
}

export const isAsset = (path: string) => /\.(jpe?g|png|gif|webp|avif|svg|ico|pdf|zip|mp4|mp3|webm|woff2?|ttf|css|js|xml|txt)$/i.test(path.split('?')[0]);
