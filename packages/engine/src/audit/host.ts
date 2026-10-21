// Hosting, DNS and URL-behaviour checks. These answer readiness questions
// (where is DNS, is the site already on Cloudflare) and catch behaviours a
// migration must reproduce (https/www/trailing-slash redirects, real 404s).
import { resolveNs, resolve4 } from 'node:dns/promises';
import { get } from '../http.ts';

export type HostInfo = {
  domain: string;
  nameservers: string[];
  dnsProvider: string | null;
  onCloudflare: boolean;
  hosting: string | null;
  server: string | null;
  httpsRedirect: boolean | null;
  wwwBehaviour: string;
  trailingSlash: 'redirects-to-slash' | 'redirects-to-no-slash' | 'both-served' | 'unknown';
  notFound: { status: number; soft404: boolean };
};

const DNS_PROVIDERS: [RegExp, string][] = [
  [/cloudflare\.com$/, 'Cloudflare'],
  [/awsdns/, 'Amazon Route 53'],
  [/domaincontrol\.com$/, 'GoDaddy'],
  [/registrar-servers\.com$/, 'Namecheap'],
  [/googledomains\.com$|ns-cloud-/, 'Google Cloud DNS'],
  [/siteground/, 'SiteGround'],
  [/bluehost/, 'Bluehost'],
  [/hostinger|dns-parking/, 'Hostinger'],
  [/wpengine/, 'WP Engine'],
  [/kinsta/, 'Kinsta'],
  [/ionos|ui-dns/, 'IONOS'],
  [/123-reg/, '123 Reg'],
  [/azure-dns/, 'Azure DNS'],
  [/digitalocean/, 'DigitalOcean'],
  [/vercel-dns/, 'Vercel'],
];

const HOSTS: [(h: Record<string, string>) => boolean, string][] = [
  [(h) => /wpe|wpengine/i.test(h['x-powered-by'] ?? '') || 'wpe-backend' in h, 'WP Engine'],
  [(h) => 'x-kinsta-cache' in h || /kinsta/i.test(h['x-edge-location'] ?? ''), 'Kinsta'],
  [(h) => 'x-siteground-optimizer' in h || /siteground/i.test(h['host-header'] ?? '') || 'x-sg-id' in h, 'SiteGround'],
  [(h) => 'x-litespeed-cache' in h || /litespeed/i.test(h['server'] ?? ''), 'LiteSpeed host (Hostinger, A2…)'],
  [(h) => 'x-pantheon-styx-hostname' in h, 'Pantheon'],
  [(h) => /flywheel/i.test(h['x-fw-server'] ?? '' + (h['server'] ?? '')), 'Flywheel'],
  [(h) => 'x-ac' in h && /wordpress\.com/i.test(h['x-hacker'] ?? h['host-header'] ?? ''), 'WordPress.com'],
  [(h) => /nginx/i.test(h['server'] ?? ''), 'nginx (self-managed or VPS)'],
  [(h) => /apache/i.test(h['server'] ?? ''), 'Apache (shared or VPS)'],
];

export async function hostInfo(origin: string, homeHeaders: Record<string, string>): Promise<HostInfo> {
  const host = new URL(origin).host;
  const apex = host.replace(/^www\./, '');
  const nameservers = await resolveNs(apex).catch(() => [] as string[]);
  const dnsProvider = DNS_PROVIDERS.find(([re]) => nameservers.some((n) => re.test(n.toLowerCase())))?.[1] ?? (nameservers.length ? nameservers[0] : null);

  const http = await get(`http://${host}/`, { maxRedirects: 0 });
  // With maxRedirects 0 the first hop holds the answer.
  const first = (r: { chain: { status: number; location: string | null }[] }) => r.chain[0] ?? { status: 0, location: null };
  const h0 = first(http);
  const httpsRedirect = h0.status === 0 ? null : h0.status >= 300 && h0.status < 400 && (h0.location ?? '').startsWith('https://');

  const other = host.startsWith('www.') ? apex : `www.${apex}`;
  const otherHasDns = await resolve4(other).then(() => true).catch(() => false);
  let wwwBehaviour = `${other} has no DNS record`;
  if (otherHasDns) {
    const o = await get(`https://${other}/`, { maxRedirects: 0 });
    const o0 = first(o);
    const loc = o0.location ?? '';
    wwwBehaviour = o0.status >= 300 && o0.status < 400 && loc.includes(host) ? `${other} → ${host} (${o0.status})` : `${other} answers ${o0.status} (should redirect to ${host})`;
  }

  // Trailing slash: WordPress serves /feed/; asking for /feed shows the rule.
  let trailingSlash: HostInfo['trailingSlash'] = 'unknown';
  const n0 = first(await get(`${origin}/feed`, { maxRedirects: 0 }));
  if ([301, 308].includes(n0.status)) trailingSlash = (n0.location ?? '').endsWith('/') ? 'redirects-to-slash' : 'redirects-to-no-slash';
  else if (n0.status === 200) trailingSlash = 'both-served';

  const nf = await get(`${origin}/atria-audit-${Date.now().toString(36)}/`, { maxRedirects: 3 });
  const server = homeHeaders['server'] ?? null;
  return {
    domain: apex,
    nameservers,
    dnsProvider,
    onCloudflare: nameservers.some((n) => /cloudflare\.com$/i.test(n)) || Boolean(homeHeaders['cf-ray']),
    hosting: HOSTS.find(([test]) => test(homeHeaders))?.[1] ?? null,
    server,
    httpsRedirect,
    wwwBehaviour,
    trailingSlash,
    notFound: { status: nf.status, soft404: nf.status === 200 },
  };
}
