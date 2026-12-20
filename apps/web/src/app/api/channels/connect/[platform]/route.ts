import { linkedinAuthorizeUrl, mastodonAuthorizeUrl, mastodonInstanceInfo, mastodonRegisterApp, normalizeInstance, xAuthorizeUrl, AdapterError } from '@sendiz/adapters';
import { AuthzError, putSecret, requireRole } from '@sendiz/db';
import { mastodonApps } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { assertChannelQuota } from '@/lib/channels';
import { db } from '@/lib/db';
import { pkce, saveOAuthState } from '@/lib/oauth-state';
import { appCredentials, enabledPlatformsLive, redirectUri, ssrfFetch } from '@/lib/platform-env';
import { NEEDS_PKCE, WAVE_B, waveBAuthorizeUrl } from '@/lib/wave-b';
import type { PlatformId } from '@sendiz/adapters';
import { limit } from '@/lib/security/rate-limit';

/** Start an OAuth connection. GET /api/channels/connect/{x|linkedin|mastodon}?workspace=<id>&instance=<host>&return=<path> */
export async function GET(req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform } = await params;
  const url = new URL(req.url);
  const workspaceId = url.searchParams.get('workspace') ?? '';
  // Only known same-site destinations (no open redirect).
  const requested = url.searchParams.get('return') ?? '';
  const returnTo = /^\/app\/[\w\-/]*$/.test(requested) || requested === '/onboarding' ? requested : '/app';
  const back = (msg: string) => NextResponse.redirect(new URL(`${returnTo}?connect_error=${encodeURIComponent(msg)}`, process.env.APP_URL));
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(new URL('/login', process.env.APP_URL));
  try {
    const rl = await limit('connect:user', user.id, 20, '10 m');
    if (!rl.success) return back('Too many connection attempts. Try again in a few minutes.');
    const access = await requireRole(db(), { userId: user.id, workspaceId, minWorkspaceRole: 'manager' });
    await assertChannelQuota(access.orgId);
    if (platform === 'x') {
      const app = await appCredentials('x', access.orgId);
      if (!app) return back('X is not configured yet.');
      const { verifier, challenge } = pkce();
      const state = await saveOAuthState({ platform, workspaceId, userId: user.id, verifier, returnTo });
      return NextResponse.redirect(xAuthorizeUrl({ clientId: app.clientId, redirectUri: redirectUri('x'), state, codeChallenge: challenge }));
    }
    if (platform === 'linkedin') {
      const app = await appCredentials('linkedin', access.orgId);
      if (!app) return back('LinkedIn is not configured yet.');
      const state = await saveOAuthState({ platform, workspaceId, userId: user.id, returnTo });
      return NextResponse.redirect(linkedinAuthorizeUrl({ clientId: app.clientId, redirectUri: redirectUri('linkedin'), state }));
    }
    if (platform === 'mastodon') {
      const instance = normalizeInstance(url.searchParams.get('instance') ?? '');
      // Every request to a user-chosen instance goes through the SSRF guard.
      const info = await mastodonInstanceInfo(instance, { fetch: ssrfFetch });
      let app = await appCredentials('mastodon', access.orgId, instance);
      if (!app) {
        app = await mastodonRegisterApp(instance, redirectUri('mastodon'), { fetch: ssrfFetch });
        const secretId = await putSecret(db(), { clientSecret: app.clientSecret }, `mastodon-app:${instance}`);
        await db().insert(mastodonApps).values({ instance, clientId: app.clientId, secretId, maxChars: info.maxChars }).onConflictDoNothing();
      } else {
        await db().update(mastodonApps).set({ maxChars: info.maxChars }).where(eq(mastodonApps.instance, instance));
      }
      const state = await saveOAuthState({ platform, workspaceId, userId: user.id, instance, returnTo });
      return NextResponse.redirect(mastodonAuthorizeUrl({ instance, clientId: app.clientId, redirectUri: redirectUri('mastodon'), state }));
    }
    if (WAVE_B.includes(platform as PlatformId)) {
      const p = platform as PlatformId;
      // Behind a feature flag until the platform's app review passes (admin panel or ENABLED_WAVE_B).
      if (!(await enabledPlatformsLive()).includes(p)) return back('This platform is coming soon. We are finishing its app review.');
      const app = await appCredentials(p, access.orgId);
      if (!app) return back('This platform is not configured yet.');
      const pk = NEEDS_PKCE.includes(p) ? pkce() : null;
      const state = await saveOAuthState({ platform, workspaceId, userId: user.id, verifier: pk?.verifier, returnTo });
      return NextResponse.redirect(waveBAuthorizeUrl(p, app, redirectUri(p), state, pk?.challenge));
    }
    return back('That platform cannot be connected this way.');
  } catch (e) {
    if (e instanceof AuthzError) return back('You need manager access to connect channels.');
    if (e instanceof AdapterError || (e as Error).name === 'SsrfError' || (e as Error).name === 'ActionError' || e instanceof Error) {
      return back((e as Error).name === 'SsrfError' ? 'That server address is not allowed.' : (e as Error).message);
    }
    throw e;
  }
}
