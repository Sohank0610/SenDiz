/**
 * TikTok (Wave B; Content Posting API, behind a flag until TikTok's audit passes).
 * Built from developers.tiktok.com: Login Kit v2 (authorize, /v2/oauth/token/ with
 * client_key; refresh tokens), /v2/post/publish/creator_info/query/, Direct Post
 * /v2/post/publish/video/init/ with FILE_UPLOAD chunks, /v2/post/publish/status/fetch/,
 * and /v2/video/query/ for counts. Until the app is audited TikTok only allows SELF_ONLY
 * posts, so the privacy level comes from creator_info (never assumed).
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

export const TIKTOK_SCOPES = ['user.info.basic', 'video.publish', 'video.list'];
const API = 'https://open.tiktokapis.com';
const CHUNK = 10 * 1024 * 1024;

export function tiktokAuthorizeUrl(p: { clientKey: string; redirectUri: string; state: string; codeChallenge: string }) {
  const q = new URLSearchParams({ client_key: p.clientKey, redirect_uri: p.redirectUri, state: p.state, response_type: 'code', scope: TIKTOK_SCOPES.join(','), code_challenge: p.codeChallenge, code_challenge_method: 'S256' });
  return `https://www.tiktok.com/v2/auth/authorize/?${q}`;
}

async function token(body: Record<string, string>, ctx: AdapterContext) {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'TikTok app credentials are not configured.');
  const { data } = await request<{ access_token: string; expires_in: number; refresh_token: string; open_id: string; scope: string }>(ctx.fetch, 'TikTok', `${API}/v2/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...body, client_key: ctx.app.clientId, client_secret: ctx.app.clientSecret }),
  });
  return data;
}

export async function tiktokExchangeCode(p: { code: string; redirectUri: string; codeVerifier: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const t = await token({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri, code_verifier: p.codeVerifier }, ctx);
  const me = await request<{ data: { user: { open_id: string; display_name: string; avatar_url?: string } } }>(ctx.fetch, 'TikTok', `${API}/v2/user/info/?fields=open_id,display_name,avatar_url`, { headers: bearer(t.access_token) });
  const u = me.data.data.user;
  return [{ externalId: u.open_id, displayName: u.display_name, avatarUrl: u.avatar_url ?? null, credentials: { accessToken: t.access_token, refreshToken: t.refresh_token }, expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + t.expires_in * 1000), scopes: t.scope?.split(',') ?? TIKTOK_SCOPES, meta: { openId: u.open_id } }];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const tiktokAdapter: PlatformAdapter = {
  platform: 'tiktok',
  refreshable: true,

  async refresh(credentials, ctx) {
    const t = await token({ grant_type: 'refresh_token', refresh_token: str(credentials.refreshToken, 'TikTok refresh token') }, ctx);
    return { credentials: { accessToken: t.access_token, refreshToken: t.refresh_token }, expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + t.expires_in * 1000) };
  },

  async validate(credentials, _meta, ctx) {
    const me = await request<{ data: { user: { display_name: string } } }>(ctx.fetch, 'TikTok', `${API}/v2/user/info/?fields=display_name`, { headers: bearer(str(credentials.accessToken, 'TikTok token')) });
    return { displayName: me.data.data.user.display_name };
  },

  async publish(input, ctx) {
    const tok = str(input.credentials.accessToken, 'TikTok token');
    const video = input.media.find((m) => m.mime.startsWith('video/'));
    if (!video) throw new AdapterError('permanent', 'MEDIA_REQUIRED', 'TikTok posts need a video.');
    const info = await request<{ data: { privacy_level_options: string[]; max_video_post_duration_sec?: number } }>(ctx.fetch, 'TikTok', `${API}/v2/post/publish/creator_info/query/`, { method: 'POST', headers: bearer(tok), json: {} });
    const options = info.data.data.privacy_level_options ?? [];
    const privacy = options.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : options[0];
    if (!privacy) throw new AdapterError('permanent', 'TIKTOK_CANNOT_POST', 'TikTok is not letting this account post right now.');
    if (info.data.data.max_video_post_duration_sec && video.durationMs && video.durationMs / 1000 > info.data.data.max_video_post_duration_sec) {
      throw new AdapterError('permanent', 'VIDEO_TOO_LONG', `This TikTok account can post videos up to ${info.data.data.max_video_post_duration_sec} seconds.`);
    }
    const chunks = Math.max(1, Math.floor(video.bytes / CHUNK));
    const chunkSize = chunks === 1 ? video.bytes : CHUNK;
    const init = await request<{ data: { publish_id: string; upload_url: string } }>(ctx.fetch, 'TikTok', `${API}/v2/post/publish/video/init/`, {
      headers: bearer(tok),
      json: { post_info: { title: input.text.slice(0, 2200), privacy_level: privacy, disable_comment: false, disable_duet: false, disable_stitch: false }, source_info: { source: 'FILE_UPLOAD', video_size: video.bytes, chunk_size: chunkSize, total_chunk_count: chunks } },
    });
    const bytes = await video.load();
    for (let i = 0; i < chunks; i++) {
      const start = i * chunkSize;
      const end = i === chunks - 1 ? bytes.length : start + chunkSize; // last chunk absorbs the remainder
      await request(ctx.fetch, 'TikTok', init.data.data.upload_url, { method: 'PUT', headers: { 'Content-Type': video.mime, 'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}` }, body: new Blob([bytes.slice(start, end)]), timeoutMs: 300_000 });
    }
    for (let i = 0; i < 60; i++) {
      const s = await request<{ data: { status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] } }>(ctx.fetch, 'TikTok', `${API}/v2/post/publish/status/fetch/`, { headers: bearer(tok), json: { publish_id: init.data.data.publish_id } });
      const d = s.data.data;
      if (d.status === 'PUBLISH_COMPLETE') {
        const id = d.publicaly_available_post_id?.[0] ? String(d.publicaly_available_post_id[0]) : init.data.data.publish_id;
        return { externalId: id, url: null }; // the public URL needs the username, which TikTok doesn't return here
      }
      if (d.status === 'FAILED') throw new AdapterError('permanent', 'TIKTOK_FAILED', `TikTok rejected the video: ${d.fail_reason ?? 'unknown reason'}`);
      await sleep(i < 5 ? 3_000 : 6_000);
    }
    throw new AdapterError('transient', 'TIKTOK_PROCESSING', 'TikTok is still processing the video. SenDiz will check again.');
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    if (!/^\d+$/.test(externalId)) return null; // private (SELF_ONLY) posts have no public id
    const { data } = await request<{ data: { videos?: { view_count?: number; like_count?: number; comment_count?: number; share_count?: number }[] } }>(
      ctx.fetch, 'TikTok', `${API}/v2/video/query/?fields=view_count,like_count,comment_count,share_count`, { headers: bearer(str(credentials.accessToken, 'TikTok token')), json: { filters: { video_ids: [externalId] } } },
    );
    const v = data.data.videos?.[0];
    return v ? { views: v.view_count ?? null, likes: v.like_count ?? null, comments: v.comment_count ?? null, shares: v.share_count ?? null } : null;
  },

  async delete() {
    throw new AdapterError('permanent', 'DELETE_UNSUPPORTED', 'TikTok does not allow deleting videos through its API. Delete it in the TikTok app.');
  },
};
