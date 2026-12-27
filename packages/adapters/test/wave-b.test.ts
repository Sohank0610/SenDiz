import { describe, expect, it } from 'vitest';
import { preflight } from '../src/preflight';
import { facebookAdapter, instagramAdapter, threadsAdapter } from '../src/platforms/meta';
import { linkedinPagesAdapter } from '../src/platforms/linkedin-pages';
import { gbpAdapter, youtubeAdapter, youtubeSnippet } from '../src/platforms/google';
import { tiktokAdapter } from '../src/platforms/tiktok';
import { pinterestAdapter } from '../src/platforms/pinterest';
import { ADAPTERS, waveBAppFromEnv } from '../src/registry';
import { AdapterError, type MediaItem, type PublishInput } from '../src/types';

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

function fake(route: (c: Call) => [number, unknown, Record<string, string>?]) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    let body: unknown = init?.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* keep */ } }
    const c = { url: String(input), method: init?.method ?? 'GET', headers, body };
    calls.push(c);
    const [status, json, h] = route(c);
    return new Response(json === undefined ? null : JSON.stringify(json), { status, headers: { 'content-type': 'application/json', ...h } });
  }) as typeof fetch;
  return { f, calls };
}

const img = (over: Partial<MediaItem> = {}): MediaItem => ({ id: 'm1', mime: 'image/jpeg', bytes: 4, load: async () => new Uint8Array([1, 2, 3, 4]), publicUrl: async () => 'https://r2.example/signed.jpg', ...over });
const vid = (bytes: number): MediaItem => ({ id: 'v1', mime: 'video/mp4', bytes, durationMs: 15_000, load: async () => new Uint8Array(bytes) });
const base = (over: Partial<PublishInput> = {}): PublishInput => ({ credentials: { accessToken: 'tok' }, meta: {}, text: 'Hello', media: [], idempotencyKey: 'pt_1', ...over });

describe('Wave B adapters (Phase 5 step 9)', () => {
  it('every Wave B platform has an adapter, and stays blocked by pre-flight until enabled', () => {
    for (const p of ['facebook', 'instagram', 'threads', 'linkedin_page', 'youtube', 'tiktok', 'gbp', 'pinterest'] as const) {
      expect(ADAPTERS[p]?.platform).toBe(p);
      const input = { platform: p, channel: { status: 'connected' as const, tokenExpiresAt: null, meta: {}, displayName: 'x' }, text: 'hi', thread: null, media: [], scheduledAt: new Date(), now: new Date() };
      expect(preflight({ ...input, enabledPlatforms: [] }).map((i) => i.code)).toContain('PLATFORM_DISABLED');
      expect(preflight({ ...input, enabledPlatforms: [p] }).map((i) => i.code)).not.toContain('PLATFORM_DISABLED');
    }
  });

  it('app credentials come from the spec env names', () => {
    const env = { META_APP_ID: 'm', META_APP_SECRET: 's', TIKTOK_CLIENT_KEY: 'k', TIKTOK_CLIENT_SECRET: 't', GOOGLE_CLIENT_ID: 'g', GOOGLE_CLIENT_SECRET: 'h' };
    expect(waveBAppFromEnv('instagram', env)).toEqual({ clientId: 'm', clientSecret: 's' });
    expect(waveBAppFromEnv('tiktok', env)).toEqual({ clientId: 'k', clientSecret: 't' });
    expect(waveBAppFromEnv('gbp', env)).toEqual({ clientId: 'g', clientSecret: 'h' });
    expect(waveBAppFromEnv('pinterest', env)).toBeUndefined();
  });

  it('Facebook: text post to the Page feed, then the first comment', async () => {
    const { f, calls } = fake((c) => [200, c.url.includes('/comments') ? { id: 'c1' } : { id: '123_456' }]);
    const r = await facebookAdapter.publish(base({ meta: { pageId: '123' }, firstComment: 'Menu: link' }), { fetch: f });
    expect(r.externalId).toBe('123_456');
    expect(calls[0]!.url).toMatch(/graph\.facebook\.com\/v25\.0\/123\/feed$/);
    expect(calls[0]!.body).toEqual({ message: 'Hello' });
    expect(calls[1]!.url).toMatch(/123_456\/comments$/);
  });

  it('Instagram: container from the signed URL, publish, permalink; refuses text-only', async () => {
    const { f, calls } = fake((c) => {
      if (c.url.endsWith('/media')) return [200, { id: 'container1' }];
      if (c.url.endsWith('/media_publish')) return [200, { id: 'media9' }];
      if (c.url.includes('fields=status_code')) return [200, { status_code: 'FINISHED' }];
      return [200, { permalink: 'https://instagram.com/p/abc' }];
    });
    const r = await instagramAdapter.publish(base({ meta: { igUserId: '17841' }, media: [img()] }), { fetch: f });
    expect(r).toEqual({ externalId: 'media9', url: 'https://instagram.com/p/abc' });
    expect(calls[0]!.body).toEqual({ image_url: 'https://r2.example/signed.jpg', caption: 'Hello' });
    expect(calls[1]!.url).toContain('container1?fields=status_code'); // waits until the photo is ready
    expect(calls[2]!.body).toEqual({ creation_id: 'container1' });
    await expect(instagramAdapter.publish(base({ meta: { igUserId: '1' } }), { fetch: f })).rejects.toMatchObject({ code: 'MEDIA_REQUIRED' });
  });

  it('Instagram: a post without a photo is stopped before publishing', () => {
    const input = { platform: 'instagram' as const, channel: { status: 'connected' as const, tokenExpiresAt: null, meta: {}, displayName: 'x' }, text: 'hi', thread: null, media: [], enabledPlatforms: ['instagram' as const], scheduledAt: new Date(), now: new Date() };
    expect(preflight(input).map((i) => i.code)).toContain('MEDIA_REQUIRED');
  });

  it('Instagram: falls back to basic counts without the insights permission', async () => {
    const { f } = fake((c) => (c.url.includes('/insights') ? [403, { error: { message: 'no permission', code: 10 } }] : [200, { like_count: 7, comments_count: 2 }]));
    expect(await instagramAdapter.fetchMetrics!({ accessToken: 't' }, {}, 'media9', { fetch: f })).toEqual({ likes: 7, comments: 2 });
  });

  it('Threads: text post, thread parts as replies', async () => {
    let n = 0;
    const { f, calls } = fake((c) => [200, c.url.includes('/threads_publish') ? { id: `post${++n}` } : c.url.endsWith('/threads') ? { id: `cont${n}` } : { permalink: 'https://threads.net/@cafe/post/1' }]);
    const r = await threadsAdapter.publish(base({ meta: { threadsUserId: 'u1' }, thread: ['part 2'] }), { fetch: f });
    expect(r.externalId).toBe('post1');
    const creates = calls.filter((c) => c.url.endsWith('/threads')).map((c) => c.body);
    expect(creates).toEqual([{ text: 'Hello', media_type: 'TEXT' }, { text: 'part 2', media_type: 'TEXT', reply_to_id: 'post1' }]);
  });

  it('LinkedIn Pages: posts with the organization as author', async () => {
    const { f, calls } = fake(() => [201, {}, { 'x-restli-id': 'urn:li:share:9' }]);
    const r = await linkedinPagesAdapter.publish(base({ meta: { organizationId: '555' } }), { fetch: f });
    expect(r.externalId).toBe('urn:li:share:9');
    expect((calls[0]!.body as { author: string }).author).toBe('urn:li:organization:555');
  });

  it('YouTube: resumable upload with title from the first line', async () => {
    const { f, calls } = fake((c) => (c.method === 'PUT' ? [200, { id: 'vid123' }] : [200, {}, { location: 'https://upload.example/session1' }]));
    const r = await youtubeAdapter.publish(base({ text: 'Monsoon menu <new>\nFive chai flavours.', media: [vid(1000)] }), { fetch: f });
    expect(r).toEqual({ externalId: 'vid123', url: 'https://www.youtube.com/watch?v=vid123' });
    expect(calls[0]!.headers['x-upload-content-length']).toBe('1000');
    expect((calls[0]!.body as { snippet: { title: string } }).snippet.title).toBe('Monsoon menu new');
    expect(calls[1]!.url).toBe('https://upload.example/session1');
    expect(youtubeSnippet('x'.repeat(150)).title).toHaveLength(100);
  });

  it('TikTok: privacy from creator_info, chunked upload, waits for PUBLISH_COMPLETE', async () => {
    const size = 25 * 1024 * 1024; // 2 chunks of 10 MB, the last one absorbs the remaining 5 MB
    const { f, calls } = fake((c) => {
      if (c.url.includes('creator_info')) return [200, { data: { privacy_level_options: ['SELF_ONLY'] } }];
      if (c.url.includes('/video/init/')) return [200, { data: { publish_id: 'pub1', upload_url: 'https://upload.tiktok.example/1' } }];
      if (c.url.includes('status/fetch')) return [200, { data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] } }];
      return [201, {}];
    });
    const r = await tiktokAdapter.publish(base({ media: [vid(size)] }), { fetch: f });
    expect(r.externalId).toBe('pub1');
    const init = calls.find((c) => c.url.includes('/video/init/'))!.body as { post_info: { privacy_level: string }; source_info: { total_chunk_count: number; chunk_size: number } };
    expect(init.post_info.privacy_level).toBe('SELF_ONLY'); // unaudited apps: never assume public
    expect(init.source_info.total_chunk_count).toBe(2);
    const ranges = calls.filter((c) => c.method === 'PUT').map((c) => c.headers['content-range']);
    expect(ranges).toEqual([`bytes 0-${10 * 1024 * 1024 - 1}/${size}`, `bytes ${10 * 1024 * 1024}-${size - 1}/${size}`]);
  });

  it('Google Business Profile: local post with photo URL and a Learn more button for links', async () => {
    const { f, calls } = fake(() => [200, { name: 'accounts/1/locations/2/localPosts/3' }]);
    await gbpAdapter.publish(base({ text: 'Open late tonight https://cafe.example/menu', meta: { account: 'accounts/1', location: 'locations/2' }, media: [img()] }), { fetch: f });
    expect(calls[0]!.url).toBe('https://mybusiness.googleapis.com/v4/accounts/1/locations/2/localPosts');
    expect(calls[0]!.body).toMatchObject({ topicType: 'STANDARD', media: [{ mediaFormat: 'PHOTO', sourceUrl: 'https://r2.example/signed.jpg' }], callToAction: { actionType: 'LEARN_MORE', url: 'https://cafe.example/menu' } });
  });

  it('Pinterest: pin to the board with base64 image and link', async () => {
    const { f, calls } = fake(() => [201, { id: 'pin77' }]);
    const r = await pinterestAdapter.publish(base({ text: 'Chai guide\nAll 5 flavours https://cafe.example', meta: { boardId: 'b1' }, media: [img()] }), { fetch: f });
    expect(r).toEqual({ externalId: 'pin77', url: 'https://www.pinterest.com/pin/pin77/' });
    expect(calls[0]!.body).toMatchObject({ board_id: 'b1', title: 'Chai guide', link: 'https://cafe.example', media_source: { source_type: 'image_base64', data: 'AQIDBA==' } });
    await expect(pinterestAdapter.publish(base({ meta: { boardId: 'b1' } }), { fetch: f })).rejects.toBeInstanceOf(AdapterError);
  });
});
