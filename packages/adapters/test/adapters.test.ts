import { describe, expect, it } from 'vitest';
import { guardedFetch } from '../src/fetch-adapter';
import { blueskyAdapter, blueskyConnect } from '../src/platforms/bluesky';
import { discordAdapter, discordConnect } from '../src/platforms/discord';
import { linkedinAdapter, toLittleText } from '../src/platforms/linkedin';
import { mastodonAdapter, mastodonInstanceInfo } from '../src/platforms/mastodon';
import { telegramAdapter, telegramConnect } from '../src/platforms/telegram';
import { xAdapter } from '../src/platforms/x';
import { AdapterError, type PublishInput } from '../src/types';

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

/** Recording fake fetch: route(url, method) -> [status, json, headers?]. */
function fake(route: (c: Call) => [number, unknown, Record<string, string>?]) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    let body: unknown = init?.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* keep */ } }
    if (body instanceof URLSearchParams) body = Object.fromEntries(body);
    const c = { url: String(input instanceof Request ? input.url : input), method: init?.method ?? 'GET', headers, body };
    calls.push(c);
    const [status, json, h] = route(c);
    return new Response(json === undefined ? null : JSON.stringify(json), { status, headers: { 'content-type': 'application/json', ...h } });
  }) as typeof fetch;
  return { f, calls };
}

const base = (over: Partial<PublishInput> = {}): PublishInput => ({ credentials: { accessToken: 'tok' }, meta: {}, text: 'Hello', media: [], idempotencyKey: 'pt_1', ...over });

describe('X v2', () => {
  it('posts, threads as replies, and adds the first comment', async () => {
    let n = 0;
    const { f, calls } = fake(() => [201, { data: { id: `t${++n}` } }]);
    const r = await xAdapter.publish(base({ thread: ['part 2'], firstComment: 'link in comments', meta: { username: 'cafe' } }), { fetch: f });
    expect(r).toEqual({ externalId: 't1', url: 'https://x.com/cafe/status/t1' });
    expect(calls.map((c) => c.body)).toEqual([
      { text: 'Hello' },
      { text: 'part 2', reply: { in_reply_to_tweet_id: 't1' } },
      { text: 'link in comments', reply: { in_reply_to_tweet_id: 't1' } },
    ]);
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
  });

  it('rotates the refresh token on refresh', async () => {
    const { f, calls } = fake(() => [200, { access_token: 'new', refresh_token: 'r2', expires_in: 7200 }]);
    const r = await xAdapter.refresh({ refreshToken: 'r1' }, { fetch: f, app: { clientId: 'cid', clientSecret: 's' } });
    expect(r.credentials).toEqual({ accessToken: 'new', refreshToken: 'r2' });
    expect(calls[0]!.body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'r1' });
    expect(calls[0]!.headers.authorization).toMatch(/^Basic /);
  });

  it('classifies 503 as transient, 429 as rate limited, 401 as auth', async () => {
    for (const [status, kind] of [[503, 'transient'], [429, 'rate_limited'], [401, 'auth'], [400, 'permanent']] as const) {
      const { f } = fake(() => [status, { title: 'err' }, { 'retry-after': '30' }]);
      const err = await xAdapter.publish(base(), { fetch: f }).catch((e) => e);
      expect(err).toBeInstanceOf(AdapterError);
      expect(err.kind).toBe(kind);
    }
  });
});

describe('LinkedIn', () => {
  it('escapes Little Text Format and keeps hashtags clickable', () => {
    expect(toLittleText('Sale (today) #Diwali @ 50%_off')).toBe('Sale \\(today\\) {hashtag|\\#|Diwali} \\@ 50%\\_off');
  });
  it('posts to /rest/posts with version headers and reads x-restli-id', async () => {
    const { f, calls } = fake(() => [201, undefined, { 'x-restli-id': 'urn:li:share:123' }]);
    const r = await linkedinAdapter.publish(base({ meta: { personId: 'abc' } }), { fetch: f });
    expect(r.externalId).toBe('urn:li:share:123');
    expect(calls[0]!.url).toBe('https://api.linkedin.com/rest/posts');
    expect(calls[0]!.headers['linkedin-version']).toMatch(/^\d{6}$/);
    expect(calls[0]!.body).toMatchObject({ author: 'urn:li:person:abc', visibility: 'PUBLIC', lifecycleState: 'PUBLISHED' });
  });
  it('is not refreshable (60-day tokens)', async () => {
    await expect(linkedinAdapter.refresh({}, { fetch })).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('Mastodon', () => {
  it('sends an Idempotency-Key per part and threads replies', async () => {
    let n = 0;
    const { f, calls } = fake(() => [200, { id: `s${++n}`, url: `https://m.example/@me/s${n}` }]);
    await mastodonAdapter.publish(base({ thread: ['two'], meta: { instance: 'm.example', accountId: '1' } }), { fetch: f });
    expect(calls[0]!.headers['idempotency-key']).toBe('pt_1');
    expect(calls[1]!.headers['idempotency-key']).toBe('pt_1:1');
    expect(calls[1]!.body).toMatchObject({ status: 'two', in_reply_to_id: 's1' });
  });
  it('instance discovery goes through the SSRF guard', async () => {
    const ctx = { fetch: guardedFetch({ resolve: async () => ['10.0.0.8'] }) };
    await expect(mastodonInstanceInfo('evil.example', ctx)).rejects.toMatchObject({ kind: 'transient' });
    const ctx2 = { fetch: guardedFetch({ resolve: async () => ['127.0.0.1'] }) };
    await expect(mastodonInstanceInfo('localhost.example', ctx2)).rejects.toThrow(/not allowed/);
  });
});

describe('Telegram', () => {
  const app = { clientId: 'bot', clientSecret: '123:ABC' };
  it('refuses a channel where the bot is not an admin', async () => {
    const { f } = fake((c) =>
      c.url.endsWith('getChat') ? [200, { ok: true, result: { id: -1001, title: 'News', type: 'channel' } }]
      : c.url.endsWith('getMe') ? [200, { ok: true, result: { id: 9, username: 'SenDizBot' } }]
      : [200, { ok: true, result: { status: 'member' } }],
    );
    await expect(telegramConnect({ chat: '@news' }, { fetch: f, app })).rejects.toThrow(/Add @SenDizBot as an admin/);
  });
  it('sends text with sendMessage', async () => {
    const { f, calls } = fake(() => [200, { ok: true, result: { message_id: 77 } }]);
    const r = await telegramAdapter.publish(base({ meta: { chatId: -1001, username: 'news' } }), { fetch: f, app });
    expect(calls[0]!.url).toBe('https://api.telegram.org/bot123:ABC/sendMessage');
    expect(r.url).toBe('https://t.me/news/77');
  });
});

describe('Discord', () => {
  it('rejects non-webhook URLs (no arbitrary fetch)', async () => {
    await expect(discordConnect({ webhookUrl: 'https://169.254.169.254/api/webhooks/1/x' }, { fetch })).rejects.toMatchObject({ code: 'BAD_WEBHOOK' });
  });
  it('never allows @everyone pings', async () => {
    const { f, calls } = fake(() => [200, { id: 'm1', channel_id: 'c1' }]);
    await discordAdapter.publish(base({ text: '@everyone sale!', credentials: { webhookUrl: 'https://discord.com/api/webhooks/1/x' }, meta: { guildId: 'g' } }), { fetch: f });
    expect(calls[0]!.url).toMatch(/\?wait=true$/);
    expect(calls[0]!.body).toMatchObject({ allowed_mentions: { parse: [] } });
  });
});

describe('Bluesky', () => {
  it('requires an App Password, not the main password', async () => {
    await expect(blueskyConnect({ identifier: 'me.bsky.social', appPassword: 'hunter2hunter2' }, { fetch })).rejects.toMatchObject({ code: 'APP_PASSWORD_REQUIRED' });
  });
  it('reuses the stored session and returns rotated credentials', async () => {
    const jwt = (exp: number) => `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`;
    const session = { did: 'did:plc:ewvi7nxzyoun6zhxrhs64oiz', handle: 'cafe.bsky.social', accessJwt: jwt(2e9), refreshJwt: jwt(2e9), active: true };
    const { f, calls } = fake((c) => {
      if (c.url.includes('com.atproto.server.refreshSession')) return [200, { ...session, accessJwt: jwt(2e9 + 1), refreshJwt: jwt(2e9 + 2) }];
      if (c.url.includes('com.atproto.server.getSession')) return [200, { did: session.did, handle: session.handle, active: true }];
      if (c.url.includes('com.atproto.repo.createRecord')) return [200, { uri: 'at://did:plc:ewvi7nxzyoun6zhxrhs64oiz/app.bsky.feed.post/3k', cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm' }];
      return [200, {}];
    });
    const r = await blueskyAdapter.publish(base({ credentials: { session }, meta: { handle: 'cafe.bsky.social' } }), { fetch: f });
    expect(r.url).toBe('https://bsky.app/profile/cafe.bsky.social/post/3k');
    expect(calls.some((c) => c.url.includes('createSession'))).toBe(false); // no fresh login
    // Rotated tokens come back so the worker persists them in Vault.
    expect((r.credentials as { session: { refreshJwt: string } }).session.refreshJwt).toBe(jwt(2e9 + 2));
  });
});
