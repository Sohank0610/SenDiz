/**
 * SSRF guard for every server-side fetch of a user-influenced URL (spec B9): Mastodon instance
 * discovery, CSV media URLs, link previews. https only (port 443); every DNS answer is checked
 * against private/loopback/link-local/metadata ranges; the socket is pinned to the vetted IP
 * (no DNS-rebinding window); redirects are re-checked (max 3); 10 s timeout; 25 MB cap.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ['2001:db8::', 32], ['100::', 64], ['2001::', 32], ['2002::', 16],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

/** True if the address must never be fetched. */
export function isBlockedIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return blocked.check(ip, 'ipv4');
  if (v === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d): judge the embedded IPv4.
    const mapped = lower.match(/^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return blocked.check(mapped[1]!, 'ipv4');
    const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const n = (parseInt(hexMapped[1]!, 16) << 16) | parseInt(hexMapped[2]!, 16);
      return blocked.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4');
    }
    return blocked.check(ip, 'ipv6');
  }
  return true; // not an IP at all
}

export type Resolver = (host: string) => Promise<string[]>;
export const systemResolver: Resolver = async (host) =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

export interface SafeResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  url: string;
}

/** One HTTP exchange against an already-vetted IP. Injectable for tests. */
export type Requester = (
  url: URL,
  ip: string,
  init: { method: string; headers: Record<string, string>; body?: string | Buffer; maxBytes: number; timeoutMs: number },
) => Promise<SafeResponse>;

/**
 * Always answers with the vetted address, so there is no second DNS lookup. Node asks for a list
 * (`all: true`) when it may try several addresses, and for a single one otherwise.
 */
export const pinnedLookup = (ip: string): LookupFunction => (_host, options, cb) => {
  if (options.all) (cb as unknown as (e: null, list: { address: string; family: number }[]) => void)(null, [{ address: ip, family: isIP(ip) }]);
  else cb(null, ip, isIP(ip));
};

export const httpsRequester: Requester = (url, ip, init) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        host: url.hostname,
        servername: url.hostname, // TLS SNI + certificate check against the real hostname
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: init.method,
        headers: { 'User-Agent': 'SenDiz/1.0 (+https://sendiz.app)', ...init.headers, ...(init.body ? { 'Content-Length': String(Buffer.byteLength(init.body)) } : {}) },
        lookup: pinnedLookup(ip),
        timeout: init.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > init.maxBytes) {
            req.destroy(new SsrfError(`Response larger than ${init.maxBytes} bytes`));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')])),
            body: Buffer.concat(chunks),
            url: url.toString(),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new SsrfError('Request timed out')));
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });

export interface SafeFetchOptions {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | Buffer;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  resolve?: Resolver;
  requester?: Requester;
}

export async function assertSafeUrl(raw: string, resolve: Resolver = systemResolver): Promise<{ url: URL; ip: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfError('Invalid URL');
  }
  if (url.protocol !== 'https:') throw new SsrfError('Only https URLs are allowed');
  if (url.port && url.port !== '443') throw new SsrfError('Only port 443 is allowed');
  if (url.username || url.password) throw new SsrfError('Credentials in URLs are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new SsrfError('Internal hostnames are not allowed');
  }
  const addrs = isIP(host) ? [host] : await resolve(host).catch(() => {
    throw new SsrfError('Host could not be resolved');
  });
  if (addrs.length === 0) throw new SsrfError('Host could not be resolved');
  const bad = addrs.find(isBlockedIp);
  if (bad) throw new SsrfError(`Destination address ${bad} is not allowed`);
  return { url, ip: addrs[0]! };
}

export async function safeFetch(raw: string, opts: SafeFetchOptions = {}): Promise<SafeResponse> {
  const maxRedirects = opts.maxRedirects ?? 3;
  const maxBytes = opts.maxBytes ?? 25 * 1024 * 1024;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const requester = opts.requester ?? httpsRequester;
  const deadline = Date.now() + timeoutMs;
  let current = raw;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { url, ip } = await assertSafeUrl(current, opts.resolve);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SsrfError('Request timed out');
    const res = await requester(url, ip, {
      method: opts.method ?? 'GET',
      headers: opts.headers ?? {},
      body: hop === 0 ? opts.body : undefined,
      maxBytes,
      timeoutMs: remaining,
    });
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      current = new URL(res.headers.location, url).toString();
      continue;
    }
    return res;
  }
  throw new SsrfError(`More than ${maxRedirects} redirects`);
}
