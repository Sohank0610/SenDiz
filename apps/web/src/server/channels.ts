'use server';
import { blueskyConnect, discordConnect, telegramConnect, type ConnectResult, type PlatformId } from '@sendiz/adapters';
import { putSecret, updateSecret, writeAudit } from '@sendiz/db';
import { orgApiKeys } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, requestIp, run } from '@/lib/action';
import { assertChannelQuota, disconnectChannel, saveChannel } from '@/lib/channels';
import { db } from '@/lib/db';
import { appCredentials, ssrfFetch } from '@/lib/platform-env';
import { limit } from '@/lib/security/rate-limit';

async function connectWith(workspaceId: string, platform: PlatformId, connect: (orgId: string) => Promise<ConnectResult>) {
  const access = await guard({ workspaceId, minWorkspaceRole: 'manager' });
  const rl = await limit('connect:user', access.userId, 20, '10 m');
  if (!rl.success) throw new ActionError('Too many connection attempts. Try again in a few minutes.');
  await assertChannelQuota(access.orgId);
  let result: ConnectResult;
  try {
    result = await connect(access.orgId);
  } catch (e) {
    throw new ActionError((e as Error).name === 'SsrfError' ? 'That server address is not allowed.' : (e as Error).message);
  }
  await saveChannel({ orgId: access.orgId, workspaceId, userId: access.userId, platform, result, ip: await requestIp() });
  revalidatePath('/app', 'layout');
}

const ws = z.string().uuid();

export async function connectBlueskyAction(input: { workspaceId: string; identifier: string; appPassword: string; service?: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: ws, identifier: z.string().trim().min(3).max(253), appPassword: z.string().trim().max(64), service: z.string().url().optional().or(z.literal('')) }).parse(input);
    await connectWith(v.workspaceId, 'bluesky', () =>
      // A custom PDS is user-chosen: use the SSRF-guarded fetch for it.
      blueskyConnect({ identifier: v.identifier, appPassword: v.appPassword, service: v.service || undefined }, { fetch: v.service ? ssrfFetch : fetch }),
    );
    return undefined;
  });
}

export async function connectTelegramAction(input: { workspaceId: string; chat: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: ws, chat: z.string().trim().min(2).max(100) }).parse(input);
    await connectWith(v.workspaceId, 'telegram', async (orgId) => {
      const app = await appCredentials('telegram', orgId);
      if (!app) throw new ActionError('Telegram is not configured yet.');
      return telegramConnect({ chat: v.chat }, { fetch, app });
    });
    return undefined;
  });
}

export async function connectDiscordAction(input: { workspaceId: string; webhookUrl: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: ws, webhookUrl: z.string().trim().max(300) }).parse(input);
    await connectWith(v.workspaceId, 'discord', () => discordConnect({ webhookUrl: v.webhookUrl }, { fetch }));
    return undefined;
  });
}

export async function disconnectChannelAction(input: { workspaceId: string; channelId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: ws, channelId: z.string().uuid() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await disconnectChannel({ channelId: v.channelId, orgId: access.orgId, userId: access.userId, ip: await requestIp() });
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

/** An org's own X developer app: posts through it don't use SenDiz X credits (Phase 3). */
export async function saveOwnXKeyAction(input: { orgId: string; clientId: string; clientSecret: string }) {
  return run(async () => {
    const v = z.object({ orgId: ws, clientId: z.string().trim().min(10).max(200), clientSecret: z.string().trim().min(10).max(200) }).parse(input);
    const access = await guard({ orgId: v.orgId, minOrgRole: 'admin' });
    const [existing] = await db().select().from(orgApiKeys).where(and(eq(orgApiKeys.orgId, v.orgId), eq(orgApiKeys.provider, 'x')));
    if (existing) {
      await updateSecret(db(), existing.secretId, { clientSecret: v.clientSecret });
      await db().update(orgApiKeys).set({ clientId: v.clientId }).where(and(eq(orgApiKeys.orgId, v.orgId), eq(orgApiKeys.provider, 'x')));
    } else {
      const secretId = await putSecret(db(), { clientSecret: v.clientSecret }, `org-x-key:${v.orgId}`);
      await db().insert(orgApiKeys).values({ orgId: v.orgId, provider: 'x', clientId: v.clientId, secretId, createdBy: access.userId });
    }
    await writeAudit(db(), { action: 'org.updated', orgId: v.orgId, actorUserId: access.userId, meta: { ownXKey: 'saved' }, ip: await requestIp() });
    revalidatePath('/app/settings/org');
    return undefined;
  });
}
