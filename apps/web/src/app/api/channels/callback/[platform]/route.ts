import { linkedinExchangeCode, mastodonExchangeCode, xExchangeCode, type ConnectResult, type PlatformId } from '@sendiz/adapters';
import { requireRole } from '@sendiz/db';
import { mastodonApps } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertChannelQuota, saveChannel } from '@/lib/channels';
import { WAVE_B, waveBExchange } from '@/lib/wave-b';
import { db } from '@/lib/db';
import { takeOAuthState } from '@/lib/oauth-state';
import { appCredentials, enabledPlatformsLive, redirectUri, ssrfFetch } from '@/lib/platform-env';
import { clientIp } from '@/lib/security/request';

/** OAuth return URL. The state cookie binds the callback to the user and workspace that started it. */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const url = new URL(req.url);
  const s = await takeOAuthState(url.searchParams.get('state'), platform);
  const to = (path: string, q: string) => NextResponse.redirect(new URL(`${path}?${q}`, process.env.APP_URL));
  if (!s) return to('/app', `connect_error=${encodeURIComponent('The connection expired or was not started here. Try again.')}`);
  const user = await getSessionUser();
  if (!user || user.id !== s.userId) return to('/login', '');
  const code = url.searchParams.get('code');
  if (!code) return to(s.returnTo, `connect_error=${encodeURIComponent(url.searchParams.get('error_description') ?? 'Connection was cancelled.')}`);
  try {
    // Re-check: role may have changed during the redirect.
    const access = await requireRole(db(), { userId: user.id, workspaceId: s.workspaceId, minWorkspaceRole: 'manager' });
    if (WAVE_B.includes(platform as PlatformId)) {
      const p = platform as PlatformId;
      if (!(await enabledPlatformsLive()).includes(p)) return to(s.returnTo, `connect_error=${encodeURIComponent('This platform is coming soon.')}`);
      const results = await waveBExchange(p, { code, redirectUri: redirectUri(p), codeVerifier: s.verifier }, { fetch, app: await appCredentials(p, access.orgId) });
      let saved = 0;
      for (const r of results) {
        try {
          if (saved > 0) await assertChannelQuota(access.orgId); // the first was checked before the redirect
          await saveChannel({ orgId: access.orgId, workspaceId: s.workspaceId, userId: user.id, platform: p, result: r, ip: clientIp(req.headers) });
          saved++;
        } catch (e) {
          if (saved === 0) throw e;
          return to(s.returnTo, `connected=${platform}&connect_error=${encodeURIComponent(`Connected ${saved} of ${results.length}. ${(e as Error).message}`.slice(0, 200))}`);
        }
      }
      return to(s.returnTo, `connected=${platform}`);
    }
    let result: ConnectResult;
    if (platform === 'x') {
      const app = await appCredentials('x', access.orgId);
      result = await xExchangeCode({ code, redirectUri: redirectUri('x'), codeVerifier: s.verifier! }, { fetch, app });
      // Posts through an org's own X app don't consume SenDiz X credits (Phase 3).
      result.meta = { ...result.meta, ownKey: Boolean(app && app.clientId !== process.env.X_CLIENT_ID) };
    } else if (platform === 'linkedin') {
      result = await linkedinExchangeCode({ code, redirectUri: redirectUri('linkedin') }, { fetch, app: await appCredentials('linkedin', access.orgId) });
      result.meta = { ...result.meta, personId: result.externalId };
    } else if (platform === 'mastodon') {
      const [app] = await db().select().from(mastodonApps).where(eq(mastodonApps.instance, s.instance!));
      result = await mastodonExchangeCode({ instance: s.instance!, code, redirectUri: redirectUri('mastodon'), maxChars: app?.maxChars ?? 500 }, { fetch: ssrfFetch, app: await appCredentials('mastodon', access.orgId, s.instance) });
    } else return to(s.returnTo, 'connect_error=Unsupported');
    await saveChannel({ orgId: access.orgId, workspaceId: s.workspaceId, userId: user.id, platform: platform as PlatformId, result, ip: clientIp(req.headers) });
    return to(s.returnTo, `connected=${platform}`);
  } catch (e) {
    return to(s.returnTo, `connect_error=${encodeURIComponent((e as Error).message.slice(0, 200))}`);
  }
}
