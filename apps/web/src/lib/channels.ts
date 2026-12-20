import 'server-only';
import { PLATFORMS, type ConnectResult, type PlatformId } from '@sendiz/adapters';
import { PLANS, effectivePlan } from '@sendiz/billing';
import { deleteSecret, putSecret, updateSecret, withUser, writeAudit } from '@sendiz/db';
import { channels, organizations } from '@sendiz/db/schema';
import { and, count, eq, ne, sql } from '@sendiz/db/orm';
import { ActionError } from './action';
import { db } from './db';

/** Plan channel limit (B7), counted across the org; disconnected channels don't count. */
export async function assertChannelQuota(orgId: string) {
  const [org] = await db().select({ plan: organizations.plan, trialEndsAt: organizations.trialEndsAt }).from(organizations).where(eq(organizations.id, orgId));
  const plan = effectivePlan(org!.plan, org!.trialEndsAt);
  const [{ n } = { n: 0 }] = await db().select({ n: count() }).from(channels).where(and(eq(channels.orgId, orgId), ne(channels.status, 'broken')));
  if (n >= PLANS[plan].channels) throw new ActionError(`Your ${PLANS[plan].name} plan allows ${PLANS[plan].channels} channels. Upgrade to connect more.`);
}

/** Insert or reconnect a channel. Server connection: `channels` has no client INSERT grant. */
export async function saveChannel(p: { orgId: string; workspaceId: string; userId: string; platform: PlatformId; result: ConnectResult; ip?: string }) {
  const r = p.result;
  const [existing] = await db().select().from(channels).where(and(eq(channels.workspaceId, p.workspaceId), eq(channels.platform, p.platform), eq(channels.externalId, r.externalId)));
  const hasSecret = Object.keys(r.credentials).length > 0;
  if (!existing) await assertChannelQuota(p.orgId);
  let secretId = existing?.tokenSecretId ?? null;
  if (hasSecret) {
    if (secretId) await updateSecret(db(), secretId, r.credentials);
    else secretId = await putSecret(db(), r.credentials, `channel:${p.platform}:${r.externalId}:${crypto.randomUUID()}`);
  }
  const values = {
    displayName: r.displayName.slice(0, 200),
    avatarUrl: r.avatarUrl ?? null,
    tokenSecretId: secretId,
    tokenExpiresAt: r.expiresAt ?? null,
    scopes: r.scopes ?? [],
    status: 'connected' as const,
    meta: r.meta ?? {},
    lastError: null,
    refreshFailures: 0,
    expiringAlertSentAt: null,
    lastCheckedAt: new Date(),
  };
  let id: string;
  if (existing) {
    await db().update(channels).set(values).where(eq(channels.id, existing.id));
    id = existing.id;
  } else {
    const [row] = await db().insert(channels).values({ orgId: p.orgId, workspaceId: p.workspaceId, platform: p.platform, externalId: r.externalId, ...values }).returning({ id: channels.id });
    id = row!.id;
  }
  await writeAudit(db(), { action: 'workspace.updated', orgId: p.orgId, actorUserId: p.userId, targetType: 'channel', targetId: id, meta: { connected: p.platform, reconnect: Boolean(existing) }, ip: p.ip });
  return id;
}

/** Disconnect: tokens are deleted from Vault and cached profile data is cleared (spec B5). */
export async function disconnectChannel(p: { channelId: string; orgId: string; userId: string; ip?: string }) {
  const [c] = await db().select().from(channels).where(and(eq(channels.id, p.channelId), eq(channels.orgId, p.orgId)));
  if (!c) throw new ActionError('Channel not found.');
  if (c.tokenSecretId) await deleteSecret(db(), c.tokenSecretId);
  await db()
    .update(channels)
    .set({ tokenSecretId: null, tokenExpiresAt: null, status: 'broken', avatarUrl: null, lastError: 'Disconnected', meta: sql`jsonb_build_object('disconnected', true)` })
    .where(eq(channels.id, c.id));
  await writeAudit(db(), { action: 'workspace.updated', orgId: p.orgId, actorUserId: p.userId, targetType: 'channel', targetId: c.id, meta: { disconnected: c.platform }, ip: p.ip });
}

export async function listChannels(userId: string, workspaceId: string) {
  return withUser(db(), userId, (tx) =>
    tx
      .select({ id: channels.id, platform: channels.platform, displayName: channels.displayName, avatarUrl: channels.avatarUrl, status: channels.status, tokenExpiresAt: channels.tokenExpiresAt, meta: channels.meta, lastError: channels.lastError })
      .from(channels)
      .where(eq(channels.workspaceId, workspaceId)),
  );
}

export const platformName = (p: string) => PLATFORMS[p as PlatformId]?.name ?? p;
