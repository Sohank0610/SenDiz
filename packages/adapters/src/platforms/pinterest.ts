/**
 * Pinterest (Wave B, API v5; behind a flag until Pinterest approves Standard access).
 * Built from developers.pinterest.com: OAuth (/oauth/ → /v5/oauth/token with Basic auth,
 * refresh tokens), /v5/user_account, /v5/boards, /v5/pins (image_base64 source, so no public
 * URL is needed), /v5/pins/{id}/analytics, DELETE /v5/pins/{id}.
 * One channel per board.
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

export const PINTEREST_SCOPES = ['boards:read', 'pins:read', 'pins:write', 'user_accounts:read'];
const API = 'https://api.pinterest.com/v5';

export function pinterestAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string }) {
  const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, response_type: 'code', scope: PINTEREST_SCOPES.join(',') });
  return `https://www.pinterest.com/oauth/?${q}`;
}

async function token(body: Record<string, string>, ctx: AdapterContext) {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'Pinterest app credentials are not configured.');
  const basic = Buffer.from(`${ctx.app.clientId}:${ctx.app.clientSecret}`).toString('base64');
  const { data } = await request<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string }>(ctx.fetch, 'Pinterest', `${API}/oauth/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
  });
  return data;
}

export async function pinterestExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const t = await token({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri }, ctx);
  const me = await request<{ username: string; profile_image?: string }>(ctx.fetch, 'Pinterest', `${API}/user_account`, { headers: bearer(t.access_token) });
  const boards = await request<{ items: { id: string; name: string }[] }>(ctx.fetch, 'Pinterest', `${API}/boards?page_size=100`, { headers: bearer(t.access_token) });
  if (!boards.data.items?.length) throw new AdapterError('permanent', 'NO_BOARDS', 'Create a Pinterest board first, then connect again.');
  const expiresAt = new Date((ctx.now?.() ?? new Date()).getTime() + t.expires_in * 1000);
  return boards.data.items.map((b) => ({
    externalId: b.id,
    displayName: `${me.data.username} · ${b.name}`,
    avatarUrl: me.data.profile_image ?? null,
    credentials: { accessToken: t.access_token, refreshToken: t.refresh_token ?? null },
    expiresAt,
    scopes: t.scope?.split(',') ?? PINTEREST_SCOPES,
    meta: { boardId: b.id, username: me.data.username },
  }));
}

export const pinterestAdapter: PlatformAdapter = {
  platform: 'pinterest',
  refreshable: true,

  async refresh(credentials, ctx) {
    const t = await token({ grant_type: 'refresh_token', refresh_token: str(credentials.refreshToken, 'Pinterest refresh token') }, ctx);
    return { credentials: { accessToken: t.access_token, refreshToken: t.refresh_token ?? credentials.refreshToken }, expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + t.expires_in * 1000) };
  },

  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ username: string }>(ctx.fetch, 'Pinterest', `${API}/user_account`, { headers: bearer(str(credentials.accessToken, 'Pinterest token')) });
    return { displayName: data.username };
  },

  async publish(input, ctx) {
    const img = input.media.find((m) => m.mime.startsWith('image/'));
    if (!img) throw new AdapterError('permanent', 'MEDIA_REQUIRED', 'Pins need an image.');
    const link = /https?:\/\/\S+/.exec(input.text)?.[0];
    const [first = '', ...rest] = input.text.split('\n');
    const { data } = await request<{ id: string }>(ctx.fetch, 'Pinterest', `${API}/pins`, {
      headers: bearer(str(input.credentials.accessToken, 'Pinterest token')),
      json: {
        board_id: str(input.meta.boardId, 'board id'),
        title: first.slice(0, 100),
        description: (rest.join('\n').trim() || input.text).slice(0, 500),
        ...(link ? { link } : {}),
        ...(img.altText ? { alt_text: img.altText.slice(0, 500) } : {}),
        media_source: { source_type: 'image_base64', content_type: img.mime, data: Buffer.from(await img.load()).toString('base64') },
      },
      timeoutMs: 120_000,
    });
    return { externalId: data.id, url: `https://www.pinterest.com/pin/${data.id}/` };
  },

  async fetchMetrics(credentials, _meta, externalId, ctx) {
    const end = (ctx.now?.() ?? new Date()).toISOString().slice(0, 10);
    const start = new Date(Date.parse(end) - 29 * 86_400_000).toISOString().slice(0, 10);
    const { data } = await request<{ all?: { lifetime_metrics?: Record<string, number>; summary_metrics?: Record<string, number> } }>(
      ctx.fetch, 'Pinterest', `${API}/pins/${encodeURIComponent(externalId)}/analytics?start_date=${start}&end_date=${end}&metric_types=IMPRESSION,SAVE,PIN_CLICK,OUTBOUND_CLICK`, { headers: bearer(str(credentials.accessToken, 'Pinterest token')) },
    );
    const s = data.all?.summary_metrics ?? data.all?.lifetime_metrics;
    return s ? { impressions: s.IMPRESSION ?? null, shares: s.SAVE ?? null, clicks: (s.PIN_CLICK ?? 0) + (s.OUTBOUND_CLICK ?? 0) } : null;
  },

  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'Pinterest', `${API}/pins/${encodeURIComponent(externalId)}`, { method: 'DELETE', headers: bearer(str(credentials.accessToken, 'Pinterest token')) });
  },
};
