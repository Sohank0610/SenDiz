/**
 * X (Twitter) API v2, OAuth 2.0 user context (PKCE). Built from developer.x.com docs:
 * POST /2/tweets, POST /2/oauth2/token, GET /2/users/me, media upload v2 (/2/media/upload).
 * Org "own key" support: the worker passes the org's client id/secret in ctx.app.
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type MediaItem, type PlatformAdapter, type PublishInput } from '../types';
import { isVideo } from '../media/magic';

const API = 'https://api.x.com/2';
export const X_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'];

function basic(ctx: AdapterContext) {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'X app credentials are not configured.');
  return { Authorization: `Basic ${Buffer.from(`${ctx.app.clientId}:${ctx.app.clientSecret}`).toString('base64')}` };
}

export function xAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string; codeChallenge: string }) {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    scope: X_SCOPES.join(' '),
    state: p.state,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://x.com/i/oauth2/authorize?${q}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

const expiry = (secs: number, ctx: AdapterContext) => new Date((ctx.now?.() ?? new Date()).getTime() + secs * 1000);

export async function xExchangeCode(p: { code: string; redirectUri: string; codeVerifier: string }, ctx: AdapterContext): Promise<ConnectResult> {
  const { data } = await request<TokenResponse>(ctx.fetch, 'X', `${API}/oauth2/token`, {
    method: 'POST',
    headers: { ...basic(ctx), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: p.code, grant_type: 'authorization_code', redirect_uri: p.redirectUri, code_verifier: p.codeVerifier, client_id: ctx.app!.clientId }),
  });
  const me = await request<{ data: { id: string; name: string; username: string; profile_image_url?: string } }>(ctx.fetch, 'X', `${API}/users/me?user.fields=profile_image_url`, { headers: bearer(data.access_token) });
  return {
    externalId: me.data.data.id,
    displayName: `${me.data.data.name} (@${me.data.data.username})`,
    avatarUrl: me.data.data.profile_image_url ?? null,
    credentials: { accessToken: data.access_token, refreshToken: data.refresh_token ?? null },
    expiresAt: expiry(data.expires_in, ctx),
    scopes: data.scope?.split(' ') ?? X_SCOPES,
    meta: { username: me.data.data.username },
  };
}

async function uploadMedia(token: string, m: MediaItem, ctx: AdapterContext): Promise<string> {
  const bytes = await m.load();
  if (!isVideo(m.mime) && m.mime !== 'image/gif') {
    const form = new FormData();
    form.append('media', new Blob([bytes], { type: m.mime }));
    form.append('media_category', 'tweet_image');
    const { data } = await request<{ data: { id: string } }>(ctx.fetch, 'X', `${API}/media/upload`, { method: 'POST', headers: bearer(token), body: form });
    return data.data.id;
  }
  // Chunked upload for video and GIF: initialize -> append (5 MB chunks) -> finalize -> poll status.
  const category = isVideo(m.mime) ? 'tweet_video' : 'tweet_gif';
  const init = await request<{ data: { id: string } }>(ctx.fetch, 'X', `${API}/media/upload/initialize`, {
    headers: bearer(token),
    json: { media_type: m.mime, total_bytes: bytes.byteLength, media_category: category },
  });
  const id = init.data.data.id;
  const CHUNK = 5 * 1024 * 1024;
  for (let i = 0, seg = 0; i < bytes.byteLength; i += CHUNK, seg++) {
    const form = new FormData();
    form.append('media', new Blob([bytes.slice(i, i + CHUNK)]));
    form.append('segment_index', String(seg));
    await request(ctx.fetch, 'X', `${API}/media/upload/${id}/append`, { method: 'POST', headers: bearer(token), body: form, timeoutMs: 120_000 });
  }
  let fin = await request<{ data: { processing_info?: { state: string; check_after_secs?: number } } }>(ctx.fetch, 'X', `${API}/media/upload/${id}/finalize`, { method: 'POST', headers: bearer(token) });
  for (let tries = 0; fin.data.data.processing_info && fin.data.data.processing_info.state !== 'succeeded'; tries++) {
    const info = fin.data.data.processing_info;
    if (info.state === 'failed' || tries > 60) throw new AdapterError('permanent', 'MEDIA_PROCESSING_FAILED', 'X could not process the video. Re-export it as MP4 (H.264, AAC).');
    await new Promise((r) => setTimeout(r, (info.check_after_secs ?? 2) * 1000));
    fin = await request(ctx.fetch, 'X', `${API}/media/upload?command=STATUS&media_id=${id}`, { headers: bearer(token) });
  }
  if (m.altText) {
    await request(ctx.fetch, 'X', `${API}/media/metadata`, { headers: bearer(token), json: { id, metadata: { alt_text: { text: m.altText.slice(0, 1000) } } } }).catch(() => undefined);
  }
  return id;
}

async function tweet(token: string, body: Record<string, unknown>, ctx: AdapterContext): Promise<string> {
  const { data } = await request<{ data: { id: string } }>(ctx.fetch, 'X', `${API}/tweets`, { headers: bearer(token), json: body });
  return data.data.id;
}

const stripUrls = (s: string) => s.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

export const xAdapter: PlatformAdapter = {
  platform: 'x',
  refreshable: true,

  async refresh(credentials, ctx) {
    const { data } = await request<TokenResponse>(ctx.fetch, 'X', `${API}/oauth2/token`, {
      method: 'POST',
      headers: { ...basic(ctx), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: str(credentials.refreshToken, 'X refresh token'), client_id: ctx.app!.clientId }),
    });
    // X rotates refresh tokens: always persist the new one.
    return { credentials: { accessToken: data.access_token, refreshToken: data.refresh_token ?? credentials.refreshToken }, expiresAt: expiry(data.expires_in, ctx) };
  },

  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ data: { name: string; username: string } }>(ctx.fetch, 'X', `${API}/users/me`, { headers: bearer(str(credentials.accessToken, 'X access token')) });
    return { displayName: `${data.data.name} (@${data.data.username})` };
  },

  async publish(input: PublishInput, ctx) {
    const token = str(input.credentials.accessToken, 'X access token');
    const mediaIds: string[] = [];
    for (const m of input.media) mediaIds.push(await uploadMedia(token, m, ctx));
    const firstId = await tweet(token, { text: input.text, ...(mediaIds.length ? { media: { media_ids: mediaIds } } : {}) }, ctx);
    let parent = firstId;
    for (const part of input.thread ?? []) parent = await tweet(token, { text: part, reply: { in_reply_to_tweet_id: parent } }, ctx);
    if (input.firstComment) await tweet(token, { text: input.firstComment, reply: { in_reply_to_tweet_id: firstId } }, ctx);
    const username = typeof input.meta.username === 'string' ? input.meta.username : 'i';
    return { externalId: firstId, url: `https://x.com/${username}/status/${firstId}` };
  },

  async findRecent({ credentials, text, since }, ctx) {
    const token = str(credentials.accessToken, 'X access token');
    const me = await request<{ data: { id: string; username: string } }>(ctx.fetch, 'X', `${API}/users/me`, { headers: bearer(token) });
    const q = new URLSearchParams({ max_results: '10', start_time: since.toISOString(), 'tweet.fields': 'text,created_at' });
    const { data } = await request<{ data?: { id: string; text: string }[] }>(ctx.fetch, 'X', `${API}/users/${me.data.data.id}/tweets?${q}`, { headers: bearer(token) });
    const hit = data.data?.find((t) => stripUrls(t.text) === stripUrls(text));
    return hit ? { externalId: hit.id, url: `https://x.com/${me.data.data.username}/status/${hit.id}` } : null;
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const { data } = await request<{ data: { public_metrics: { like_count: number; reply_count: number; retweet_count: number; quote_count: number; impression_count?: number } } }>(
      ctx.fetch, 'X', `${API}/tweets/${externalId}?tweet.fields=public_metrics`, { headers: bearer(str(credentials.accessToken, 'X access token')) },
    );
    const m = data.data.public_metrics;
    return { likes: m.like_count, comments: m.reply_count, shares: m.retweet_count + m.quote_count, impressions: m.impression_count ?? null };
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'X', `${API}/tweets/${externalId}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'X access token')) });
  },
};
