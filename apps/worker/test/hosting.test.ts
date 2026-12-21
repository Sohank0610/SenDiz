import { describe, expect, it } from 'vitest';
import { healthPort, keepAliveUrl, pingKeepAlive } from '../src/hosting';

describe('worker hosting helpers', () => {
  it('prefers Render PORT, then WORKER_HEALTH_PORT, then 8081', () => {
    expect(healthPort({ PORT: '10000', WORKER_HEALTH_PORT: '8081' })).toBe(10000);
    expect(healthPort({ WORKER_HEALTH_PORT: '9090' })).toBe(9090);
    expect(healthPort({})).toBe(8081);
    expect(healthPort({ PORT: 'abc' })).toBe(8081);
    expect(healthPort({ PORT: '70000' })).toBe(8081);
  });

  it('builds the keep-alive URL from KEEPALIVE_URL or RENDER_EXTERNAL_URL', () => {
    expect(keepAliveUrl({ RENDER_EXTERNAL_URL: 'https://sendiz-worker.onrender.com' })).toBe('https://sendiz-worker.onrender.com/healthz');
    expect(keepAliveUrl({ KEEPALIVE_URL: 'https://x.example/', RENDER_EXTERNAL_URL: 'https://y.example' })).toBe('https://x.example/healthz');
    expect(keepAliveUrl({ KEEPALIVE_URL: 'off', RENDER_EXTERNAL_URL: 'https://y.example' })).toBeNull();
    expect(keepAliveUrl({})).toBeNull();
    expect(keepAliveUrl({ KEEPALIVE_URL: 'not a url' })).toBeNull();
    expect(keepAliveUrl({ KEEPALIVE_URL: 'ftp://x.example' })).toBeNull();
  });

  it('a ping fails loudly on a non-2xx answer', async () => {
    const ok = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    const bad = (async () => new Response('', { status: 503 })) as typeof fetch;
    await expect(pingKeepAlive('https://x.example/healthz', ok)).resolves.toBeUndefined();
    await expect(pingKeepAlive('https://x.example/healthz', bad)).rejects.toThrow('503');
  });
});
