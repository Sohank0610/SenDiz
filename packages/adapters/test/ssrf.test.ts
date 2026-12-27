import { describe, expect, it } from 'vitest';
import { createServer, connect } from 'node:net';
import { assertSafeUrl, isBlockedIp, pinnedLookup, safeFetch, SsrfError, type Requester } from '../src/ssrf';

const publicResolver = async () => ['93.184.216.34'];

describe('SSRF guard (B9)', () => {
  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'https://169.254.169.254/latest/meta-data/',
    'https://localhost/admin',
    'https://127.0.0.1/',
    'https://10.0.0.5/',
    'https://172.16.3.4/',
    'https://192.168.1.1/',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://[::ffff:169.254.169.254]/',
    'https://[::ffff:a9fe:a9fe]/',
    'https://example.com:8443/',
    'https://user:pass@example.com/',
    'ftp://example.com/x',
  ])('rejects %s', async (url) => {
    await expect(assertSafeUrl(url, publicResolver)).rejects.toBeInstanceOf(SsrfError);
  });

  it.each([true, false])('the pinned address works with a real socket (several addresses allowed: %s)', async (autoSelectFamily) => {
    const server = createServer((s) => s.end());
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const { port } = server.address() as { port: number };
    const remote = await new Promise<string | undefined>((resolve, reject) => {
      const s = connect({ host: 'pinned.example', port, lookup: pinnedLookup('127.0.0.1'), autoSelectFamily });
      s.on('connect', () => { resolve(s.remoteAddress); s.destroy(); });
      s.on('error', reject);
    });
    server.close();
    expect(remote).toBe('127.0.0.1');
  });

  it('rejects a public-looking hostname that resolves to a private address', async () => {
    await expect(assertSafeUrl('https://evil.example', async () => ['8.8.8.8', '10.1.2.3'])).rejects.toThrow(/10\.1\.2\.3/);
    await expect(assertSafeUrl('https://rebind.example', async () => ['169.254.169.254'])).rejects.toThrow(/not allowed/);
  });

  it('allows a public https URL and pins the vetted IP', async () => {
    const r = await assertSafeUrl('https://mastodon.social/api/v2/instance', publicResolver);
    expect(r.ip).toBe('93.184.216.34');
  });

  it('re-checks every redirect and blocks a redirect into the metadata service', async () => {
    const requester: Requester = async (url) =>
      url.hostname === 'cdn.example'
        ? { status: 302, headers: { location: 'https://169.254.169.254/latest/' }, body: Buffer.alloc(0), url: url.toString() }
        : { status: 200, headers: {}, body: Buffer.from('ok'), url: url.toString() };
    await expect(safeFetch('https://cdn.example/img.png', { resolve: publicResolver, requester })).rejects.toThrow(/not allowed/);
  });

  it('caps redirects at 3', async () => {
    let n = 0;
    const requester: Requester = async (url) => ({ status: 301, headers: { location: `https://hop${++n}.example/` }, body: Buffer.alloc(0), url: url.toString() });
    await expect(safeFetch('https://start.example/', { resolve: publicResolver, requester })).rejects.toThrow(/redirects/);
  });

  it('classifies addresses', () => {
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('2606:4700::1111')).toBe(false);
    expect(isBlockedIp('100.64.0.1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
  });
});
