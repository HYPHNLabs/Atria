// SSRF guard. The service fetches URLs that strangers type in, so it must
// never be steered at itself, the VM's cloud metadata service or anything
// else on a private network. Checks run in two places:
//   1. before a request: the URL's scheme, port and host, and every address
//      its name resolves to (assertPublicUrl);
//   2. when the socket connects: the address actually dialled (guardedLookup),
//      so a DNS answer that changes between the two checks (rebinding) is
//      still refused.
// Redirects are followed one hop at a time by the engine, and every hop goes
// through both checks again.
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';

export class BlockedTargetError extends Error {
  readonly code = 'blocked_target';
  constructor(message: string) {
    super(message);
    this.name = 'BlockedTargetError';
  }
}

// Two lists: Node checks an IPv4 address against IPv6 rules too (as
// ::ffff:a.b.c.d), so the IPv4-mapped rule below would otherwise block every
// IPv4 address.
const blocked4 = new BlockList();
const blocked6 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT (also some cloud metadata, e.g. 100.100.100.200)
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including 169.254.169.254 cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, including 255.255.255.255
] as const)
  blocked4.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['::', 96], // IPv4-compatible (deprecated)
  ['::ffff:0:0', 96], // IPv4-mapped: would reach any IPv4 address, private ones included
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments (Teredo, ORCHID, ...)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4: embeds an IPv4 address
  ['fc00::', 7], // unique local, including fd00:ec2::254 cloud metadata
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const)
  blocked6.addSubnet(net, prefix, 'ipv6');

/** True for any address that is not a normal public unicast address. */
export function isBlockedIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = isIP(bare);
  if (family === 4) return blocked4.check(bare, 'ipv4');
  if (family === 6) return blocked6.check(bare, 'ipv6');
  return true; // not an IP at all: refuse rather than guess
}

const ALLOWED_PORTS = new Set(['', '80', '443']);
const LOCAL_NAMES = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|test|invalid|example)$/i;

export type GuardOptions = { allowPrivate?: boolean };

/**
 * Checks a URL's shape without touching the network: http(s) only, no
 * credentials, standard ports, and a host that is not an internal name or a
 * private IP literal. Returns the parsed URL.
 */
export function checkUrlShape(input: string, opts: GuardOptions = {}): URL {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new BlockedTargetError('That is not a valid URL.');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BlockedTargetError('Only http and https URLs can be audited.');
  if (u.username || u.password) throw new BlockedTargetError('URLs with a username or password cannot be audited.');
  if (opts.allowPrivate) return u;
  if (!ALLOWED_PORTS.has(u.port)) throw new BlockedTargetError('Only sites on the standard ports (80 and 443) can be audited.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isBlockedIp(host)) throw new BlockedTargetError('That address is on a private or reserved network and cannot be audited.');
    return u;
  }
  if (!host.includes('.') || LOCAL_NAMES.test(host.replace(/\.$/, ''))) throw new BlockedTargetError('That host name is not a public website.');
  return u;
}

type Resolver = (host: string) => Promise<LookupAddress[]>;
const systemResolve: Resolver = (host) =>
  new Promise((resolve, reject) => dnsLookup(host, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))));

/**
 * Full pre-flight check: shape, then every address the host resolves to.
 * A host with any private address is refused, even if it also has public ones.
 */
export async function assertPublicUrl(input: string, opts: GuardOptions & { resolve?: Resolver } = {}): Promise<URL> {
  const u = checkUrlShape(input, opts);
  if (opts.allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return u;
  let addrs: LookupAddress[];
  try {
    addrs = await (opts.resolve ?? systemResolve)(host);
  } catch {
    throw new BlockedTargetError(`Could not find ${host} in DNS.`);
  }
  if (!addrs.length) throw new BlockedTargetError(`Could not find ${host} in DNS.`);
  if (addrs.some((a) => isBlockedIp(a.address))) throw new BlockedTargetError(`${host} points to a private or reserved network address and cannot be audited.`);
  return u;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * A drop-in for dns.lookup used by the HTTP client's sockets. It resolves as
 * usual, then refuses the connection if any resolved address is private.
 */
export function guardedLookup(opts: GuardOptions = {}) {
  return (hostname: string, options: LookupOptions, callback: LookupCallback): void => {
    dnsLookup(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return callback(err, []);
      const list = addrs as LookupAddress[];
      if (!opts.allowPrivate && (!list.length || list.some((a) => isBlockedIp(a.address)))) {
        const e = new BlockedTargetError(`${hostname} resolves to a private or reserved address`) as unknown as NodeJS.ErrnoException;
        e.code = 'EBLOCKEDTARGET';
        return callback(e, []);
      }
      if (options.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}
