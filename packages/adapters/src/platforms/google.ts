/**
 * Google platforms (Wave B, behind flags until Google's verification passes). Built from
 * developers.google.com: OAuth 2.0 for web server apps (offline access → refresh tokens),
 * YouTube Data API v3 (resumable videos.insert, videos.list statistics, videos.delete,
 * channels.list mine=true), and Business Profile APIs (accounts.list, locations.list,
 * v4 accounts.locations.localPosts create/delete).
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
export const GBP_SCOPES = ['https://www.googleapis.com/auth/business.manage'];

export function googleAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string; scopes: string[] }) {
  const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, response_type: 'code', scope: p.scopes.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function googleToken(body: Record<string, string>, ctx: AdapterContext) {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'Google app credentials are not configured.');
  const { data } = await request<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string }>(ctx.fetch, 'Google', 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...body, client_id: ctx.app.clientId, client_secret: ctx.app.clientSecret }),
  });
  return data;
}

const exp = (ctx: AdapterContext, s: number) => new Date((ctx.now?.() ?? new Date()).getTime() + s * 1000);

async function googleRefresh(credentials: Record<string, unknown>, ctx: AdapterContext) {
  const t = await googleToken({ grant_type: 'refresh_token', refresh_token: str(credentials.refreshToken, 'Google refresh token') }, ctx);
  return { credentials: { accessToken: t.access_token, refreshToken: credentials.refreshToken }, expiresAt: exp(ctx, t.expires_in) };
}

// ------------------------------------------------------------------ YouTube

export async function youtubeExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const t = await googleToken({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri }, ctx);
  if (!t.refresh_token) throw new AdapterError('auth', 'NO_REFRESH_TOKEN', 'Google did not grant offline access. Remove SenDiz from your Google account permissions and connect again.');
  const { data } = await request<{ items?: { id: string; snippet: { title: string; thumbnails?: { default?: { url?: string } } } }[] }>(ctx.fetch, 'YouTube', 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: bearer(t.access_token) });
  const ch = data.items?.[0];
  if (!ch) throw new AdapterError('permanent', 'NO_CHANNEL', 'This Google account has no YouTube channel.');
  return [{ externalId: ch.id, displayName: ch.snippet.title, avatarUrl: ch.snippet.thumbnails?.default?.url ?? null, credentials: { accessToken: t.access_token, refreshToken: t.refresh_token }, expiresAt: exp(ctx, t.expires_in), scopes: YOUTUBE_SCOPES, meta: { channelId: ch.id } }];
}

/** First line → title (≤ 100 chars, no angle brackets); full text → description (≤ 5,000). */
export function youtubeSnippet(text: string) {
  const clean = text.replace(/[<>]/g, '');
  const [first = 'Untitled', ...rest] = clean.split('\n');
  const title = first.trim().slice(0, 100) || 'Untitled';
  return { title, description: (rest.length ? rest.join('\n').trim() : clean).slice(0, 5000) };
}

export const youtubeAdapter: PlatformAdapter = {
  platform: 'youtube',
  refreshable: true,
  refresh: (c, ctx) => googleRefresh(c, ctx),

  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ items?: { snippet: { title: string } }[] }>(ctx.fetch, 'YouTube', 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: bearer(str(credentials.accessToken, 'YouTube token')) });
    return { displayName: data.items?.[0]?.snippet.title };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'YouTube token');
    const video = input.media.find((m) => m.mime.startsWith('video/'));
    if (!video) throw new AdapterError('permanent', 'MEDIA_REQUIRED', 'YouTube posts need a video.');
    const meta = { snippet: youtubeSnippet(input.text), status: { privacyStatus: (input.meta.privacy as string) ?? 'public', selfDeclaredMadeForKids: false } };
    const start = await request(ctx.fetch, 'YouTube', 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      headers: { ...bearer(token), 'X-Upload-Content-Type': video.mime, 'X-Upload-Content-Length': String(video.bytes) },
      json: meta,
    });
    const uploadUrl = start.headers.get('location');
    if (!uploadUrl) throw new AdapterError('transient', 'NO_UPLOAD_URL', 'YouTube did not return an upload URL.');
    const bytes = await video.load();
    const up = await request<{ id: string }>(ctx.fetch, 'YouTube', uploadUrl, { method: 'PUT', headers: { ...bearer(token), 'Content-Type': video.mime }, body: new Blob([bytes]), timeoutMs: 600_000 });
    return { externalId: up.data.id, url: `https://www.youtube.com/watch?v=${up.data.id}` };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const { data } = await request<{ items?: { statistics: { viewCount?: string; likeCount?: string; commentCount?: string } }[] }>(
      ctx.fetch, 'YouTube', `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(externalId)}`, { headers: bearer(str(credentials.accessToken, 'YouTube token')) },
    );
    const s = data.items?.[0]?.statistics;
    return s ? { views: Number(s.viewCount ?? 0), likes: Number(s.likeCount ?? 0), comments: Number(s.commentCount ?? 0) } : null;
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'YouTube', `https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(externalId)}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'YouTube token')) });
  },
};

// ------------------------------------------------------------------ Google Business Profile

/** One channel per business location the account manages. */
export async function gbpExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const t = await googleToken({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri }, ctx);
  if (!t.refresh_token) throw new AdapterError('auth', 'NO_REFRESH_TOKEN', 'Google did not grant offline access. Remove SenDiz from your Google account permissions and connect again.');
  const accounts = await request<{ accounts?: { name: string; accountName?: string }[] }>(ctx.fetch, 'Google Business Profile', 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts', { headers: bearer(t.access_token) });
  const out: ConnectResult[] = [];
  for (const a of accounts.data.accounts ?? []) {
    const locs = await request<{ locations?: { name: string; title: string }[] }>(ctx.fetch, 'Google Business Profile', `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?readMask=name,title&pageSize=100`, { headers: bearer(t.access_token) });
    for (const l of locs.data.locations ?? []) {
      out.push({ externalId: `${a.name}/${l.name}`, displayName: l.title, credentials: { accessToken: t.access_token, refreshToken: t.refresh_token }, expiresAt: exp(ctx, t.expires_in), scopes: GBP_SCOPES, meta: { account: a.name, location: l.name } });
    }
  }
  if (!out.length) throw new AdapterError('permanent', 'NO_LOCATIONS', 'This Google account manages no Business Profile locations.');
  return out;
}

export const gbpAdapter: PlatformAdapter = {
  platform: 'gbp',
  refreshable: true,
  refresh: (c, ctx) => googleRefresh(c, ctx),

  async validate(credentials, meta, ctx) {
    const { data } = await request<{ title?: string }>(ctx.fetch, 'Google Business Profile', `https://mybusinessbusinessinformation.googleapis.com/v1/${str(meta.location, 'location')}?readMask=title`, { headers: bearer(str(credentials.accessToken, 'Google token')) });
    return { displayName: data.title };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'Google token');
    const parent = `${str(input.meta.account, 'account')}/${str(input.meta.location, 'location')}`;
    const photo = input.media.find((m) => m.mime.startsWith('image/'));
    const body: Record<string, unknown> = { languageCode: (input.meta.languageCode as string) ?? 'en', summary: input.text.slice(0, 1500), topicType: 'STANDARD' };
    if (photo) {
      if (!photo.publicUrl) throw new AdapterError('permanent', 'MEDIA_URL_UNAVAILABLE', 'Google Business Profile needs a public photo URL.');
      body.media = [{ mediaFormat: 'PHOTO', sourceUrl: await photo.publicUrl() }];
    }
    const link = /https?:\/\/\S+/.exec(input.text)?.[0];
    if (link) body.callToAction = { actionType: 'LEARN_MORE', url: link };
    const { data } = await request<{ name: string; searchUrl?: string }>(ctx.fetch, 'Google Business Profile', `https://mybusiness.googleapis.com/v4/${parent}/localPosts`, { headers: bearer(token), json: body });
    return { externalId: data.name, url: data.searchUrl ?? null };
  },

  async fetchMetrics() {
    return null; // per-post insights are no longer offered by the Business Profile APIs
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'Google Business Profile', `https://mybusiness.googleapis.com/v4/${externalId}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'Google token')) });
  },
};
