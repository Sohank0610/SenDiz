import { AuthFrame } from '@/components/brand/auth-frame';
import { withUser } from '@sendiz/db';
import { profiles } from '@sendiz/db/schema';
import { cookies } from 'next/headers';
import { listChannels } from '@/lib/channels';
import { platformsNotSetUp } from '@/lib/platform-env';
import { eq } from '@sendiz/db/orm';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { getCurrentOrg, listMyWorkspaces } from '@/lib/tenancy';
import { Onboarding } from './onboarding';

export const metadata = { title: 'Get started', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * Onboarding: 1 org name + country (sets INR/USD), 2 user type, 3 first workspace,
 * 4 connect a channel, 5 write a first post with AI in the brand's language,
 * 6 schedule it and open the client's approval preview (the "aha" moment).
 */
export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string; connected?: string; connect_error?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const org = sp.new ? null : await getCurrentOrg(user.id);
  const [profile] = await withUser(db(), user.id, (tx) => tx.select({ userType: profiles.userType }).from(profiles).where(eq(profiles.userId, user.id)));

  let step: 1 | 2 | 3 | 4 | 5 | 6 = 1;
  let firstWs: { id: string; slug: string; primaryLanguage: string; timezone: string } | null = null;
  let firstPostId: string | null = null;
  let chans: Awaited<ReturnType<typeof listChannels>> = [];
  if (org) {
    const privileged = org.role === 'owner' || org.role === 'admin';
    const workspaces = await listMyWorkspaces(user.id, org.id);
    const jar = await cookies();
    const skipped = jar.get('sdz_onb_channels')?.value === 'done';
    const aiDone = jar.get('sdz_onb_ai')?.value === 'done';
    const previewDone = jar.get('sdz_onb_preview')?.value === 'done';
    const onbPost = jar.get('sdz_onb_post')?.value ?? null;
    const first = workspaces[0];
    if (first) firstWs = { id: first.id, slug: first.slug, primaryLanguage: first.primaryLanguage, timezone: first.timezone };
    if (!profile?.userType) step = 2;
    else if (privileged && workspaces.length === 0) step = 3;
    else if (privileged && first && aiDone && onbPost && !previewDone) {
      step = 6;
      firstPostId = onbPost;
    } else if (privileged && first && (!skipped || !aiDone)) {
      chans = await listChannels(user.id, first.id);
      if (!skipped && (chans.length === 0 || sp.connected || sp.connect_error)) step = 4;
      else if (!aiDone) step = 5;
      else redirect('/app');
    } else redirect('/app');
  }
  const notice = sp.connected ? { tone: 'success' as const, text: 'Connected! Add another or continue.' } : sp.connect_error ? { tone: 'error' as const, text: sp.connect_error } : undefined;
  return (
    <AuthFrame>
      <Onboarding
        step={step}
        org={org ? { id: org.id, country: org.country } : null}
        firstWorkspace={firstWs}
        channels={chans.map((c) => ({ id: c.id, platform: c.platform, displayName: c.displayName, status: c.status, tokenExpiresAt: c.tokenExpiresAt?.toISOString() ?? null, lastError: c.lastError, disconnected: false }))}
        telegramBot={process.env.TELEGRAM_BOT_USERNAME}
        firstPostId={firstPostId}
        notice={notice}
        notSetUp={org && step === 4 ? await platformsNotSetUp(org.id) : []}
      />
    </AuthFrame>
  );
}
