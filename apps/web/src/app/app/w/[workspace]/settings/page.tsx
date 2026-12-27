import { withUser } from '@sendiz/db';
import { workspaces } from '@sendiz/db/schema';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { eq } from '@sendiz/db/orm';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { listOrgMembers, listWorkspaceAssignments } from '@/lib/members';
import { loadWorkspace } from '@/lib/workspace';
import { brandVoices, portalAccess, reviewers, timeSlots } from '@sendiz/db/schema';
import { PortalPanel } from '@/components/approvals/portal-panel';
import { orgPlan } from '@sendiz/db';
import { PLANS } from '@sendiz/billing';
import { ReviewersPanel } from '@/components/approvals/reviewers-panel';
import { listChannels } from '@/lib/channels';
import { platformsNotSetUp } from '@/lib/platform-env';
import { ChannelsPanel } from '@/components/workspace/channels-panel';
import { SlotsPanel } from '@/components/workspace/slots-panel';
import { BrandVoicePanel } from '@/components/workspace/brand-voice-panel';
import { WorkspaceMembers } from './workspace-members';
import { WorkspaceSettingsForm } from './workspace-settings-form';

export const metadata = { title: 'Workspace settings' };

export default async function WorkspaceSettingsPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<{ connected?: string; connect_error?: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const sp = await searchParams;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  if (access.workspaceRole !== 'manager') notFound();
  const [row] = await withUser(db(), user.id, (tx) => tx.select().from(workspaces).where(eq(workspaces.id, ws.id)));
  if (!row) notFound();
  const isAdmin = access.orgRole === 'owner' || access.orgRole === 'admin';
  const [members, assignments] = isAdmin
    ? await Promise.all([listOrgMembers(user.id, access.orgId), listWorkspaceAssignments(user.id, ws.id)])
    : [[], []];

  const [chans, slots, [voice], rvs, portals, { plan }, notSetUp] = await Promise.all([
    listChannels(user.id, ws.id),
    withUser(db(), user.id, (tx) => tx.select().from(timeSlots).where(eq(timeSlots.workspaceId, ws.id))),
    withUser(db(), user.id, (tx) => tx.select().from(brandVoices).where(eq(brandVoices.workspaceId, ws.id))),
    withUser(db(), user.id, (tx) => tx.select().from(reviewers).where(eq(reviewers.workspaceId, ws.id))),
    db().select().from(portalAccess).where(eq(portalAccess.workspaceId, ws.id)),
    orgPlan(db(), access.orgId),
    platformsNotSetUp(access.orgId),
  ]);
  const notice = sp.connected ? { tone: 'success' as const, text: 'Channel connected.' } : sp.connect_error ? { tone: 'error' as const, text: sp.connect_error } : undefined;
  return (
    <div className="grid max-w-3xl gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Channels</CardTitle>
          <CardDescription>Connect the accounts this brand posts to. Tokens are encrypted and refreshed automatically.</CardDescription>
        </CardHeader>
        <CardContent>
          <ChannelsPanel
            workspaceId={ws.id}
            returnTo={`/app/w/${ws.slug}/settings`}
            telegramBot={process.env.TELEGRAM_BOT_USERNAME}
            notice={notice}
            notSetUp={notSetUp}
            channels={chans.map((c) => ({ id: c.id, platform: c.platform, displayName: c.displayName, status: c.status, tokenExpiresAt: c.tokenExpiresAt?.toISOString() ?? null, lastError: c.lastError, disconnected: Boolean((c.meta as { disconnected?: boolean }).disconnected) }))}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Posting slots</CardTitle>
          <CardDescription>Your regular posting times, in {ws.timezone}.</CardDescription>
        </CardHeader>
        <CardContent>
          <SlotsPanel workspaceId={ws.id} slots={slots.map((s) => ({ id: s.id, weekday: s.weekday, time: s.localTime }))} />
        </CardContent>
      </Card>
      <Card id="brand-voice">
        <CardHeader>
          <CardTitle className="text-lg">Brand voice</CardTitle>
          <CardDescription>Every AI caption, version and translation follows this voice.</CardDescription>
        </CardHeader>
        <CardContent>
          <BrandVoicePanel
            workspaceId={ws.id}
            version={voice?.version ?? 0}
            samples={((voice?.samples as string[] | undefined) ?? []).filter((s) => typeof s === 'string')}
            initial={voice ? { tone: voice.tone ?? '', emojiLevel: voice.emojiLevel, hashtagStyle: voice.hashtagStyle ?? '', avoidWords: voice.avoidWords, ctaStyle: voice.ctaStyle ?? '', summary: voice.summary ?? '' } : null}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Workspace</CardTitle>
          <CardDescription>Name, time zone, language and approval rules.</CardDescription>
        </CardHeader>
        <CardContent>
          <WorkspaceSettingsForm
            ws={{
              id: row.id,
              name: row.name,
              timezone: row.timezone,
              primaryLanguage: row.primaryLanguage,
              brandColor: row.brandColor ?? '',
              requireApproval: row.requireApproval,
              autoApproveHours: row.autoApproveHours,
            }}
            canDelete={isAdmin}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Client portal</CardTitle>
          <CardDescription>A read-only page for this client: calendar, approvals and reports.</CardDescription>
        </CardHeader>
        <CardContent>
          <PortalPanel
            workspaceId={ws.id}
            available={['link_whatsapp', 'everything'].includes(PLANS[plan].approvals)}
            agency={plan === 'agency'}
            domain={row.customDomain ?? ''}
            domainVerified={!!row.customDomainVerifiedAt}
            cnameTarget={process.env.PORTAL_CNAME_TARGET ?? 'cname.vercel-dns.com'}
            rows={portals.map((p) => ({ id: p.id, label: p.label, expiresAt: p.expiresAt.toISOString(), lastUsedAt: p.lastUsedAt?.toISOString() ?? null, revoked: !!p.revokedAt }))}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Client reviewers</CardTitle>
          <CardDescription>People who approve this brand's posts by link or WhatsApp. They never need an account.</CardDescription>
        </CardHeader>
        <CardContent>
          <ReviewersPanel workspaceId={ws.id} reviewers={rvs.map((r) => ({ id: r.id, name: r.name, email: r.email, whatsapp: r.whatsappE164, consentAt: r.whatsappConsentAt?.toISOString() ?? null, optedOut: !!r.whatsappOptOutAt }))} />
        </CardContent>
      </Card>
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Who can access this workspace</CardTitle>
            <CardDescription>Owners and admins can access every workspace. Members only see workspaces they are assigned to.</CardDescription>
          </CardHeader>
          <CardContent>
            <WorkspaceMembers
              workspaceId={ws.id}
              members={members.map((m) => ({ userId: m.userId, name: m.fullName ?? m.email ?? 'Unknown', orgRole: m.orgRole }))}
              assignments={assignments}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
