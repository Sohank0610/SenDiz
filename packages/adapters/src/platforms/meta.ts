/**
 * Meta platforms (Wave B, behind flags until app review passes). Built from Meta's docs:
 * - Facebook Login (dialog/oauth, oauth/access_token, fb_exchange_token for long-lived tokens).
 * - Pages API: /me/accounts (Page access tokens), /{page-id}/feed, /{page-id}/photos,
 *   /{post-id}?fields=insights / reactions / comments / shares.
 * - Instagram Graph API (content publishing): /{ig-user-id}/media → /{ig-user-id}/media_publish,
 *   container status_code polling for video, /{media-id}/insights.
 * - Threads API (graph.threads.net): /{user-id}/threads → /{user-id}/threads_publish,
 *   th_exchange_token / th_refresh_token, /{media-id}/insights.
 * Page tokens derived from a long-lived user token do not expire; Threads tokens last 60 days
 * and are refreshable. Instagram and Threads fetch media from a URL, so they use
 * MediaItem.publicUrl (a short-lived signed URL supplied by the worker).
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type MediaItem, type PlatformAdapter } from '../types';

export const GRAPH_VERSION = 'v25.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const THREADS = 'https://graph.threads.net/v1.0';

export const FACEBOOK_SCOPES = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'read_insights'];
/** Exactly what Meta's "Add all required permissions" adds; asking for more makes the login fail. */
export const INSTAGRAM_SCOPES = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish', 'business_management'];
export const THREADS_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_manage_insights'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const needApp = (ctx: AdapterContext, name: string) => {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', `${name} app credentials are not configured.`);
  return ctx.app;
};
async function mediaUrl(m: MediaItem, platform: string): Promise<string> {
  if (!m.publicUrl) throw new AdapterError('permanent', 'MEDIA_URL_UNAVAILABLE', `${platform} needs a public media URL and none was provided.`);
  return m.publicUrl();
}
const isVideo = (m: MediaItem) => m.mime.startsWith('video/');

// ------------------------------------------------------------------ Facebook Login (shared by Pages + Instagram)

export function metaAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string; scopes: string[] }) {
  const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, response_type: 'code', scope: p.scopes.join(',') });
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${q}`;
}

async function longLivedUserToken(code: string, redirectUri: string, ctx: AdapterContext): Promise<string> {
  const app = needApp(ctx, 'Meta');
  const short = await request<{ access_token: string }>(ctx.fetch, 'Facebook', `${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri, code })}`);
  const long = await request<{ access_token: string }>(ctx.fetch, 'Facebook', `${GRAPH}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: app.clientId, client_secret: app.clientSecret, fb_exchange_token: short.data.access_token })}`);
  return long.data.access_token;
}

interface PageRow { id: string; name: string; access_token: string; picture?: { data?: { url?: string } }; instagram_business_account?: { id: string; username?: string; profile_picture_url?: string } }

/** App-scoped id of the person who connected: Meta's data-deletion callback identifies people by it. */
async function metaUserId(userToken: string, ctx: AdapterContext): Promise<string> {
  const { data } = await request<{ id: string }>(ctx.fetch, 'Facebook', `${GRAPH}/me?fields=id`, { headers: bearer(userToken) });
  return data.id;
}

async function pages(userToken: string, ctx: AdapterContext, withIg: boolean): Promise<PageRow[]> {
  const fields = `id,name,access_token,picture${withIg ? ',instagram_business_account{id,username,profile_picture_url}' : ''}`;
  const { data } = await request<{ data: PageRow[] }>(ctx.fetch, 'Facebook', `${GRAPH}/me/accounts?fields=${encodeURIComponent(fields)}&limit=100`, { headers: bearer(userToken) });
  return data.data ?? [];
}

/** One channel per Facebook Page the person manages (Page tokens from a long-lived user token don't expire). */
export async function facebookExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const user = await longLivedUserToken(p.code, p.redirectUri, ctx);
  const list = await pages(user, ctx, false);
  if (!list.length) throw new AdapterError('permanent', 'NO_PAGES', 'No Facebook Pages were shared with SenDiz. Pick at least one Page when connecting.');
  const who = await metaUserId(user, ctx);
  return list.map((pg) => ({ externalId: pg.id, displayName: pg.name, avatarUrl: pg.picture?.data?.url ?? null, credentials: { accessToken: pg.access_token }, expiresAt: null, scopes: FACEBOOK_SCOPES, meta: { pageId: pg.id, metaUserId: who } }));
}

/** One channel per Instagram professional account linked to a Page. */
export async function instagramExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const user = await longLivedUserToken(p.code, p.redirectUri, ctx);
  const list = (await pages(user, ctx, true)).filter((pg) => pg.instagram_business_account);
  if (!list.length) throw new AdapterError('permanent', 'NO_INSTAGRAM', 'No Instagram professional account is linked to the Pages you shared. Link Instagram to a Facebook Page first.');
  const who = await metaUserId(user, ctx);
  return list.map((pg) => ({
    externalId: pg.instagram_business_account!.id,
    displayName: pg.instagram_business_account!.username ? `@${pg.instagram_business_account!.username}` : pg.name,
    avatarUrl: pg.instagram_business_account!.profile_picture_url ?? null,
    credentials: { accessToken: pg.access_token },
    expiresAt: null,
    scopes: INSTAGRAM_SCOPES,
    meta: { igUserId: pg.instagram_business_account!.id, pageId: pg.id, metaUserId: who },
  }));
}

const notRefreshable = (name: string) => async () => {
  throw new AdapterError('auth', 'NOT_REFRESHABLE', `${name} access was revoked or changed. Reconnect the channel.`);
};

// ------------------------------------------------------------------ Facebook Pages

export const facebookAdapter: PlatformAdapter = {
  platform: 'facebook',
  refreshable: false,
  refresh: notRefreshable('Facebook Page'),

  async validate(credentials, meta, ctx) {
    const { data } = await request<{ name: string }>(ctx.fetch, 'Facebook', `${GRAPH}/${encodeURIComponent(str(meta.pageId, 'Page id'))}?fields=name`, { headers: bearer(str(credentials.accessToken, 'Page token')) });
    return { displayName: data.name };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'Page token');
    const pageId = str(input.meta.pageId, 'Page id');
    const m = input.media[0];
    let id: string;
    if (m && isVideo(m)) {
      const form = new FormData();
      form.set('description', input.text);
      form.set('source', new Blob([await m.load()], { type: m.mime }), 'video');
      const r = await request<{ id: string }>(ctx.fetch, 'Facebook', `https://graph-video.facebook.com/${GRAPH_VERSION}/${pageId}/videos`, { method: 'POST', headers: bearer(token), body: form, timeoutMs: 300_000 });
      id = r.data.id;
    } else if (m) {
      const form = new FormData();
      form.set('message', input.text);
      form.set('source', new Blob([await m.load()], { type: m.mime }), 'image');
      const r = await request<{ id: string; post_id?: string }>(ctx.fetch, 'Facebook', `${GRAPH}/${pageId}/photos`, { method: 'POST', headers: bearer(token), body: form, timeoutMs: 120_000 });
      id = r.data.post_id ?? r.data.id;
    } else {
      const r = await request<{ id: string }>(ctx.fetch, 'Facebook', `${GRAPH}/${pageId}/feed`, { headers: bearer(token), json: { message: input.text } });
      id = r.data.id;
    }
    if (input.firstComment) await request(ctx.fetch, 'Facebook', `${GRAPH}/${id}/comments`, { headers: bearer(token), json: { message: input.firstComment } });
    return { externalId: id, url: `https://www.facebook.com/${id}` };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const token = str(credentials.accessToken, 'Page token');
    const { data } = await request<{ reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } }>(
      ctx.fetch, 'Facebook', `${GRAPH}/${encodeURIComponent(externalId)}?fields=reactions.summary(true).limit(0),comments.summary(true).limit(0),shares`, { headers: bearer(token) },
    );
    let impressions: number | null = null;
    try {
      const ins = await request<{ data: { name: string; values: { value: number }[] }[] }>(ctx.fetch, 'Facebook', `${GRAPH}/${encodeURIComponent(externalId)}/insights?metric=post_impressions`, { headers: bearer(token) });
      impressions = ins.data.data.find((d) => d.name === 'post_impressions')?.values?.[0]?.value ?? null;
    } catch {
      impressions = null; // insights need read_insights; counts above still work
    }
    return { impressions, likes: data.reactions?.summary?.total_count ?? null, comments: data.comments?.summary?.total_count ?? null, shares: data.shares?.count ?? null };
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'Facebook', `${GRAPH}/${encodeURIComponent(externalId)}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'Page token')) });
  },
};

// ------------------------------------------------------------------ Instagram (content publishing)

async function waitForContainer(base: string, id: string, token: string, ctx: AdapterContext, platform: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const { data } = await request<{ status_code?: string; status?: string }>(ctx.fetch, platform, `${base}/${id}?fields=status_code,status`, { headers: bearer(token) });
    if (data.status_code === 'FINISHED' || data.status_code === 'PUBLISHED') return;
    if (data.status_code === 'ERROR' || data.status_code === 'EXPIRED') throw new AdapterError('permanent', 'MEDIA_PROCESSING_FAILED', `${platform} could not process the media: ${data.status ?? data.status_code}`);
    await sleep(i < 5 ? 2_000 : 5_000);
  }
  throw new AdapterError('transient', 'MEDIA_PROCESSING_TIMEOUT', `${platform} is still processing the media. SenDiz will try again.`);
}

export const instagramAdapter: PlatformAdapter = {
  platform: 'instagram',
  refreshable: false,
  refresh: notRefreshable('Instagram'),

  async validate(credentials, meta, ctx) {
    const { data } = await request<{ username: string }>(ctx.fetch, 'Instagram', `${GRAPH}/${encodeURIComponent(str(meta.igUserId, 'Instagram account id'))}?fields=username`, { headers: bearer(str(credentials.accessToken, 'token')) });
    return { displayName: `@${data.username}` };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'token');
    const ig = str(input.meta.igUserId, 'Instagram account id');
    if (!input.media.length) throw new AdapterError('permanent', 'MEDIA_REQUIRED', 'Instagram posts need at least one photo or video.');
    const one = async (m: MediaItem, carousel: boolean) => {
      const url = await mediaUrl(m, 'Instagram');
      const body: Record<string, unknown> = isVideo(m) ? { media_type: carousel ? 'VIDEO' : 'REELS', video_url: url } : { image_url: url };
      if (carousel) body.is_carousel_item = true;
      else body.caption = input.text;
      if (!carousel && m.altText && !isVideo(m)) body.alt_text = m.altText.slice(0, 1000);
      const r = await request<{ id: string }>(ctx.fetch, 'Instagram', `${GRAPH}/${ig}/media`, { headers: bearer(token), json: body });
      // Photos are also fetched by Instagram in the background; publishing too early is refused.
      await waitForContainer(GRAPH, r.data.id, token, ctx, 'Instagram');
      return r.data.id;
    };
    let creation: string;
    if (input.media.length === 1) creation = await one(input.media[0]!, false);
    else {
      const children = [];
      for (const m of input.media.slice(0, 10)) children.push(await one(m, true));
      const r = await request<{ id: string }>(ctx.fetch, 'Instagram', `${GRAPH}/${ig}/media`, { headers: bearer(token), json: { media_type: 'CAROUSEL', children: children.join(','), caption: input.text } });
      await waitForContainer(GRAPH, r.data.id, token, ctx, 'Instagram');
      creation = r.data.id;
    }
    const pub = await request<{ id: string }>(ctx.fetch, 'Instagram', `${GRAPH}/${ig}/media_publish`, { headers: bearer(token), json: { creation_id: creation } });
    const { data } = await request<{ permalink?: string }>(ctx.fetch, 'Instagram', `${GRAPH}/${pub.data.id}?fields=permalink`, { headers: bearer(token) });
    if (input.firstComment) await request(ctx.fetch, 'Instagram', `${GRAPH}/${pub.data.id}/comments`, { headers: bearer(token), json: { message: input.firstComment } });
    return { externalId: pub.data.id, url: data.permalink ?? null };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const token = str(credentials.accessToken, 'token');
    type Insights = { data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] };
    const insights = await request<Insights>(ctx.fetch, 'Instagram', `${GRAPH}/${encodeURIComponent(externalId)}/insights?metric=reach,likes,comments,shares,saved`, { headers: bearer(token) }).catch(() => null);
    if (!insights) {
      // Reach, shares and saves need instagram_manage_insights; the basic counts do not.
      const { data: c } = await request<{ like_count?: number; comments_count?: number }>(ctx.fetch, 'Instagram', `${GRAPH}/${encodeURIComponent(externalId)}?fields=like_count,comments_count`, { headers: bearer(token) });
      return { likes: c.like_count ?? null, comments: c.comments_count ?? null };
    }
    const { data } = insights;
    const v = (n: string) => { const d = data.data.find((x) => x.name === n); return d?.total_value?.value ?? d?.values?.[0]?.value ?? null; };
    return { impressions: v('reach'), likes: v('likes'), comments: v('comments'), shares: v('shares'), clicks: v('saved') };
  },

  async delete() {
    throw new AdapterError('permanent', 'DELETE_UNSUPPORTED', 'Instagram does not allow deleting posts through its API. Delete it in the Instagram app.');
  },
};

// ------------------------------------------------------------------ Threads

export function threadsAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string }) {
  const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, response_type: 'code', scope: THREADS_SCOPES.join(',') });
  return `https://threads.net/oauth/authorize?${q}`;
}

export async function threadsExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const app = needApp(ctx, 'Threads');
  const short = await request<{ access_token: string; user_id: string | number }>(ctx.fetch, 'Threads', 'https://graph.threads.net/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, grant_type: 'authorization_code', redirect_uri: p.redirectUri, code: p.code }),
  });
  const long = await request<{ access_token: string; expires_in: number }>(ctx.fetch, 'Threads', `https://graph.threads.net/access_token?${new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: app.clientSecret, access_token: short.data.access_token })}`);
  const me = await request<{ id: string; username: string; threads_profile_picture_url?: string }>(ctx.fetch, 'Threads', `${THREADS}/me?fields=id,username,threads_profile_picture_url`, { headers: bearer(long.data.access_token) });
  const now = ctx.now?.() ?? new Date();
  return [{ externalId: me.data.id, displayName: `@${me.data.username}`, avatarUrl: me.data.threads_profile_picture_url ?? null, credentials: { accessToken: long.data.access_token }, expiresAt: new Date(now.getTime() + long.data.expires_in * 1000), scopes: THREADS_SCOPES, meta: { threadsUserId: me.data.id } }];
}

export const threadsAdapter: PlatformAdapter = {
  platform: 'threads',
  refreshable: true,

  async refresh(credentials, ctx) {
    const { data } = await request<{ access_token: string; expires_in: number }>(ctx.fetch, 'Threads', `https://graph.threads.net/refresh_access_token?${new URLSearchParams({ grant_type: 'th_refresh_token', access_token: str(credentials.accessToken, 'Threads token') })}`);
    return { credentials: { accessToken: data.access_token }, expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + data.expires_in * 1000) };
  },

  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ username: string }>(ctx.fetch, 'Threads', `${THREADS}/me?fields=username`, { headers: bearer(str(credentials.accessToken, 'Threads token')) });
    return { displayName: `@${data.username}` };
  },

  async publish(input, ctx) {
    const token = str(input.credentials.accessToken, 'Threads token');
    const user = str(input.meta.threadsUserId, 'Threads user id');
    const post = async (text: string, m: MediaItem | undefined, replyTo?: string) => {
      const body: Record<string, unknown> = { text };
      if (m) Object.assign(body, isVideo(m) ? { media_type: 'VIDEO', video_url: await mediaUrl(m, 'Threads') } : { media_type: 'IMAGE', image_url: await mediaUrl(m, 'Threads') });
      else body.media_type = 'TEXT';
      if (replyTo) body.reply_to_id = replyTo;
      const c = await request<{ id: string }>(ctx.fetch, 'Threads', `${THREADS}/${user}/threads`, { headers: bearer(token), json: body });
      if (m) await waitForContainer(THREADS, c.data.id, token, ctx, 'Threads');
      const p = await request<{ id: string }>(ctx.fetch, 'Threads', `${THREADS}/${user}/threads_publish`, { headers: bearer(token), json: { creation_id: c.data.id } });
      return p.data.id;
    };
    const first = await post(input.text, input.media[0]);
    let last = first;
    for (const part of input.thread ?? []) last = await post(part, undefined, last);
    const { data } = await request<{ permalink?: string }>(ctx.fetch, 'Threads', `${THREADS}/${first}?fields=permalink`, { headers: bearer(token) });
    return { externalId: first, url: data.permalink ?? null };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const { data } = await request<{ data: { name: string; values?: { value: number }[]; total_value?: { value: number } }[] }>(
      ctx.fetch, 'Threads', `${THREADS}/${encodeURIComponent(externalId)}/insights?metric=views,likes,replies,reposts,quotes`, { headers: bearer(str(credentials.accessToken, 'Threads token')) },
    );
    const v = (n: string) => { const d = data.data.find((x) => x.name === n); return d?.values?.[0]?.value ?? d?.total_value?.value ?? null; };
    return { views: v('views'), likes: v('likes'), comments: v('replies'), shares: (v('reposts') ?? 0) + (v('quotes') ?? 0) };
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'Threads', `${THREADS}/${encodeURIComponent(externalId)}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'Threads token')) });
  },
};
