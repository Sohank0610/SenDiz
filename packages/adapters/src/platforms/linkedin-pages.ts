/**
 * LinkedIn Company Pages (Wave B, Community Management API; needs LinkedIn's approval).
 * Built from learn.microsoft.com/linkedin/marketing: organizationAcls (pages the member
 * administers), Posts API with an organization author, organizationalEntityShareStatistics,
 * and OAuth refresh tokens (refreshable for approved apps).
 */
import { bearer, request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';
import { LINKEDIN_VERSION, linkedinAdapter, toLittleText } from './linkedin';

export const LINKEDIN_PAGE_SCOPES = ['rw_organization_admin', 'w_organization_social', 'r_organization_social'];
const rest = (token: string) => ({ ...bearer(token), 'LinkedIn-Version': LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' });

export function linkedinPagesAuthorizeUrl(p: { clientId: string; redirectUri: string; state: string }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, scope: LINKEDIN_PAGE_SCOPES.join(' ') });
  return `https://www.linkedin.com/oauth/v2/authorization?${q}`;
}

async function token(body: Record<string, string>, ctx: AdapterContext) {
  if (!ctx.app) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'LinkedIn app credentials are not configured.');
  const { data } = await request<{ access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number }>(ctx.fetch, 'LinkedIn', 'https://www.linkedin.com/oauth/v2/accessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...body, client_id: ctx.app.clientId, client_secret: ctx.app.clientSecret }),
  });
  return data;
}

/** One channel per Company Page the member is an ADMINISTRATOR of. */
export async function linkedinPagesExchangeCode(p: { code: string; redirectUri: string }, ctx: AdapterContext): Promise<ConnectResult[]> {
  const t = await token({ grant_type: 'authorization_code', code: p.code, redirect_uri: p.redirectUri }, ctx);
  const acl = await request<{ elements: { organization: string; role: string; state: string }[] }>(ctx.fetch, 'LinkedIn', 'https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED', { headers: rest(t.access_token) });
  const orgs = acl.data.elements ?? [];
  if (!orgs.length) throw new AdapterError('permanent', 'NO_PAGES', 'You are not an administrator of any LinkedIn Page.');
  const now = ctx.now?.() ?? new Date();
  const out: ConnectResult[] = [];
  for (const o of orgs) {
    const id = o.organization.split(':').pop()!;
    const org = await request<{ localizedName?: string }>(ctx.fetch, 'LinkedIn', `https://api.linkedin.com/rest/organizations/${id}`, { headers: rest(t.access_token) });
    out.push({
      externalId: id,
      displayName: org.data.localizedName ?? `LinkedIn Page ${id}`,
      credentials: { accessToken: t.access_token, refreshToken: t.refresh_token ?? null },
      expiresAt: new Date(now.getTime() + t.expires_in * 1000),
      scopes: LINKEDIN_PAGE_SCOPES,
      meta: { organizationId: id },
    });
  }
  return out;
}

export const linkedinPagesAdapter: PlatformAdapter = {
  platform: 'linkedin_page',
  refreshable: true,

  async refresh(credentials, ctx) {
    const t = await token({ grant_type: 'refresh_token', refresh_token: str(credentials.refreshToken, 'LinkedIn refresh token') }, ctx);
    return { credentials: { accessToken: t.access_token, refreshToken: t.refresh_token ?? credentials.refreshToken }, expiresAt: new Date((ctx.now?.() ?? new Date()).getTime() + t.expires_in * 1000) };
  },

  async validate(credentials, meta, ctx) {
    const { data } = await request<{ localizedName?: string }>(ctx.fetch, 'LinkedIn', `https://api.linkedin.com/rest/organizations/${encodeURIComponent(str(meta.organizationId, 'Page id'))}`, { headers: rest(str(credentials.accessToken, 'LinkedIn token')) });
    return { displayName: data.localizedName };
  },

  /** Same Posts API as personal profiles, with the organization as author. */
  async publish(input, ctx) {
    return linkedinAdapter.publish({ ...input, meta: { ...input.meta, authorUrn: `urn:li:organization:${str(input.meta.organizationId, 'Page id')}` } }, ctx);
  },

  async fetchMetrics(credentials, meta, externalId, ctx) {
    const org = `urn:li:organization:${str(meta.organizationId, 'Page id')}`;
    const kind = externalId.includes(':ugcPost:') ? 'ugcPosts' : 'shares';
    const { data } = await request<{ elements: { totalShareStatistics: { impressionCount?: number; likeCount?: number; commentCount?: number; shareCount?: number; clickCount?: number } }[] }>(
      ctx.fetch, 'LinkedIn', `https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(org)}&${kind}=List(${encodeURIComponent(externalId)})`, { headers: rest(str(credentials.accessToken, 'LinkedIn token')) },
    );
    const s = data.elements?.[0]?.totalShareStatistics;
    return s ? { impressions: s.impressionCount ?? null, likes: s.likeCount ?? null, comments: s.commentCount ?? null, shares: s.shareCount ?? null, clicks: s.clickCount ?? null } : null;
  },

  delete: linkedinAdapter.delete,
};

export { toLittleText };
