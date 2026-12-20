import { safeFetch, type Resolver, type Requester } from './ssrf';

/**
 * A fetch()-compatible function backed by the SSRF guard, for platforms where the host comes
 * from the user (Mastodon instances, custom Bluesky PDS).
 */
export function guardedFetch(opts: { resolve?: Resolver; requester?: Requester; maxBytes?: number } = {}): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    let body: string | Buffer | undefined;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    if (init?.body !== undefined && init.body !== null) {
      if (typeof init.body === 'string') body = init.body;
      else {
        const r = new Request('https://x.invalid', { method: 'POST', body: init.body });
        body = Buffer.from(await r.arrayBuffer());
        const ct = r.headers.get('content-type');
        if (ct && !headers['content-type']) headers['content-type'] = ct;
      }
    }
    const res = await safeFetch(url, {
      method: (init?.method as 'GET' | 'POST') ?? 'GET',
      headers,
      body,
      resolve: opts.resolve,
      requester: opts.requester,
      maxBytes: opts.maxBytes,
      timeoutMs: 30_000,
    });
    return new Response(res.status === 204 || res.status === 304 ? null : new Uint8Array(res.body), { status: res.status, headers: res.headers });
  }) as typeof fetch;
}
