/**
 * Mastodon (any instance). Built from docs.joinmastodon.org: /api/v1/apps, /oauth/authorize,
 * /oauth/token, /api/v1/accounts/verify_credentials, /api/v2/instance, /api/v2/media,
 * /api/v1/statuses (with Idempotency-Key). The instance comes from the user, so the worker
 * and web app always pass an SSRF-guarded fetch (see fetch-adapter.ts).
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

export const MASTODON_SCOPES = 'read:accounts read:statuses write:statuses write:media';

export function normalizeInstance(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^@?[^@]+@/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) throw new AdapterError('permanent', 'BAD_INSTANCE', 'Enter a Mastodon server like mastodon.social.');
  return s;
}

export async function mastodonInstanceInfo(instance: string, ctx: AdapterContext): Promise<{ maxChars: number }> {
  const { data } = await request<{ configuration?: { statuses?: { max_characters?: number } } }>(ctx.fetch, 'Mastodon', `https://${instance}/api/v2/instance`);
  return { maxChars: data.configuration?.statuses?.max_characters ?? 500 };
}

export async function mastodonRegisterApp(instance: string, redirectUri: string, ctx: AdapterContext) {
  const { data } = await request<{ client_id: string; client_secret: string }>(ctx.fetch, 'Mastodon', `https://${instance}/api/v1/apps`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_name: 'SenDiz', redirect_uris: redirectUri, scopes: MASTODON_SCOPES, website: 'https://sendiz.app' }),
  });
  return { clientId: data.client_id, clientSecret: data.client_secret };
}

export function mastodonAuthorizeUrl(p: { instance: string; clientId: string; redirectUri: string; state: string }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, scope: MASTODON_SCOPES, state: p.state });
  return `https://${p.instance}/oauth/authorize?${q}`;
}

export async function mastodonExchangeCode(p: { instance: string; code: string; redirectUri: string; maxChars: number }, ctx: AdapterContext): Promise<ConnectResult> {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'Mastodon app registration missing.');
  const { data } = await request<{ access_token: string; scope?: string }>(ctx.fetch, 'Mastodon', `https://${p.instance}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: p.code, client_id: ctx.app.clientId, client_secret: ctx.app.clientSecret, redirect_uri: p.redirectUri, scope: MASTODON_SCOPES }),
  });
  const me = await request<{ id: string; username: string; display_name: string; avatar: string; acct: string }>(ctx.fetch, 'Mastodon', `https://${p.instance}/api/v1/accounts/verify_credentials`, { headers: bearer(data.access_token) });
  return {
    externalId: me.data.id,
    displayName: `${me.data.display_name || me.data.username} (@${me.data.username}@${p.instance})`,
    avatarUrl: me.data.avatar,
    credentials: { accessToken: data.access_token },
    expiresAt: null, // Mastodon tokens do not expire
    scopes: (data.scope ?? MASTODON_SCOPES).split(' '),
    meta: { instance: p.instance, maxChars: p.maxChars, accountId: me.data.id },
  };
}

const base = (meta: Record<string, unknown>) => `https://${str(meta.instance, 'Mastodon instance')}`;
const htmlToText = (h: string) => h.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p><p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
const norm = (s: string) => s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

export const mastodonAdapter: PlatformAdapter = {
  platform: 'mastodon',
  refreshable: false,

  async refresh() {
    throw new AdapterError('auth', 'NOT_REFRESHABLE', 'Mastodon tokens do not expire; reconnect if access was revoked.');
  },

  async validate(credentials, meta, ctx) {
    const { data } = await request<{ username: string }>(ctx.fetch, 'Mastodon', `${base(meta)}/api/v1/accounts/verify_credentials`, { headers: bearer(str(credentials.accessToken, 'Mastodon token')) });
    return { displayName: data.username };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'Mastodon token');
    const b = base(input.meta);
    const mediaIds: string[] = [];
    for (const m of input.media) {
      const form = new FormData();
      form.append('file', new Blob([await m.load()], { type: m.mime }), `${m.id}.${m.mime.split('/')[1]}`);
      if (m.altText) form.append('description', m.altText.slice(0, 1500));
      let { data, status } = await request<{ id: string; url: string | null }>(ctx.fetch, 'Mastodon', `${b}/api/v2/media`, { method: 'POST', headers: bearer(token), body: form, timeoutMs: 120_000 });
      for (let i = 0; status === 202 && !data.url && i < 30; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        ({ data, status } = await request(ctx.fetch, 'Mastodon', `${b}/api/v1/media/${data.id}`, { headers: bearer(token) }));
      }
      mediaIds.push(data.id);
    }
    const post = async (status: string, key: string, extra: Record<string, unknown>) =>
      (await request<{ id: string; url: string }>(ctx.fetch, 'Mastodon', `${b}/api/v1/statuses`, {
        headers: { ...bearer(token), 'Idempotency-Key': key },
        json: { status, visibility: 'public', ...extra },
      })).data;
    const first = await post(input.text, input.idempotencyKey, mediaIds.length ? { media_ids: mediaIds } : {});
    let parent = first.id;
    for (const [i, part] of (input.thread ?? []).entries()) parent = (await post(part, `${input.idempotencyKey}:${i + 1}`, { in_reply_to_id: parent })).id;
    if (input.firstComment) await post(input.firstComment, `${input.idempotencyKey}:c`, { in_reply_to_id: first.id });
    return { externalId: first.id, url: first.url };
  },

  async findRecent({ credentials, meta, text, since }, ctx) {
    const token = str(credentials.accessToken, 'Mastodon token');
    const { data } = await request<{ id: string; url: string; content: string; created_at: string }[]>(ctx.fetch, 'Mastodon', `${base(meta)}/api/v1/accounts/${str(meta.accountId, 'account id')}/statuses?limit=20&exclude_replies=true`, { headers: bearer(token) });
    const hit = data.find((s) => new Date(s.created_at) >= since && norm(htmlToText(s.content)) === norm(text));
    return hit ? { externalId: hit.id, url: hit.url } : null;
  },

  async fetchMetrics(credentials, meta, externalId, ctx) {
    const { data } = await request<{ favourites_count: number; reblogs_count: number; replies_count: number }>(ctx.fetch, 'Mastodon', `${base(meta)}/api/v1/statuses/${externalId}`, { headers: bearer(str(credentials.accessToken, 'Mastodon token')) });
    return { likes: data.favourites_count, shares: data.reblogs_count, comments: data.replies_count };
  },

  async delete(credentials, meta, externalId, ctx) {
    await request(ctx.fetch, 'Mastodon', `${base(meta)}/api/v1/statuses/${externalId}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'Mastodon token')) });
  },
};
