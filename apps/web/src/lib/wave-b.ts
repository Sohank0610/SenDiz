import 'server-only';
import {
  facebookExchangeCode,
  FACEBOOK_SCOPES,
  gbpExchangeCode,
  GBP_SCOPES,
  googleAuthorizeUrl,
  instagramExchangeCode,
  INSTAGRAM_SCOPES,
  linkedinPagesAuthorizeUrl,
  linkedinPagesExchangeCode,
  metaAuthorizeUrl,
  pinterestAuthorizeUrl,
  pinterestExchangeCode,
  threadsAuthorizeUrl,
  threadsExchangeCode,
  tiktokAuthorizeUrl,
  tiktokExchangeCode,
  youtubeExchangeCode,
  YOUTUBE_SCOPES,
  type AppCredentials,
  type ConnectResult,
  type PlatformId,
} from '@sendiz/adapters';

export const WAVE_B: PlatformId[] = ['facebook', 'instagram', 'threads', 'linkedin_page', 'youtube', 'tiktok', 'gbp', 'pinterest'];
export const NEEDS_PKCE: PlatformId[] = ['tiktok'];

export function waveBAuthorizeUrl(platform: PlatformId, app: AppCredentials, redirectUri: string, state: string, codeChallenge?: string): string {
  const base = { clientId: app.clientId, redirectUri, state };
  switch (platform) {
    case 'facebook':
      return metaAuthorizeUrl({ ...base, scopes: FACEBOOK_SCOPES });
    case 'instagram':
      return metaAuthorizeUrl({ ...base, scopes: INSTAGRAM_SCOPES });
    case 'threads':
      return threadsAuthorizeUrl(base);
    case 'linkedin_page':
      return linkedinPagesAuthorizeUrl(base);
    case 'youtube':
      return googleAuthorizeUrl({ ...base, scopes: YOUTUBE_SCOPES });
    case 'gbp':
      return googleAuthorizeUrl({ ...base, scopes: GBP_SCOPES });
    case 'tiktok':
      return tiktokAuthorizeUrl({ clientKey: app.clientId, redirectUri, state, codeChallenge: codeChallenge! });
    case 'pinterest':
      return pinterestAuthorizeUrl(base);
    default:
      throw new Error(`${platform} is not a Wave B platform`);
  }
}

/** Exchange the OAuth code. Several channels may come back (Pages, locations, boards). */
export function waveBExchange(platform: PlatformId, p: { code: string; redirectUri: string; codeVerifier?: string }, ctx: { fetch: typeof fetch; app?: AppCredentials }): Promise<ConnectResult[]> {
  switch (platform) {
    case 'facebook':
      return facebookExchangeCode(p, ctx);
    case 'instagram':
      return instagramExchangeCode(p, ctx);
    case 'threads':
      return threadsExchangeCode(p, ctx);
    case 'linkedin_page':
      return linkedinPagesExchangeCode(p, ctx);
    case 'youtube':
      return youtubeExchangeCode(p, ctx);
    case 'gbp':
      return gbpExchangeCode(p, ctx);
    case 'tiktok':
      return tiktokExchangeCode({ ...p, codeVerifier: p.codeVerifier! }, ctx);
    case 'pinterest':
      return pinterestExchangeCode(p, ctx);
    default:
      throw new Error(`${platform} is not a Wave B platform`);
  }
}
