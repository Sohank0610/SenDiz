'use server';
import { promises as dns } from 'node:dns';
import { createPortalAccess, DomainError, revokePortalAccess, setCustomDomain, verifyCustomDomain, writeAudit } from '@sendiz/db';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, requestIp, run } from '@/lib/action';
import { appUrl } from '@/lib/approval-service';
import { db } from '@/lib/db';
import { workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';

const wrap = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DomainError) throw new ActionError(e.message);
    throw e;
  }
};

/** Managers create a read-only portal link for a client. The link is shown once. */
export async function createPortalLinkAction(input: { workspaceId: string; label: string; password?: string; days?: number }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), label: z.string().trim().min(1).max(100), password: z.string().max(100).optional(), days: z.number().int().min(1).max(365).optional() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const r = await wrap(() => createPortalAccess(db(), { orgId: access.orgId, workspaceId: v.workspaceId, label: v.label, password: v.password || null, days: v.days, createdBy: access.userId }));
    const [ws] = await db().select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, v.workspaceId));
    await writeAudit(db(), { action: 'portal.access_created', orgId: access.orgId, actorUserId: access.userId, targetType: 'portal_access', targetId: r.id, ip: await requestIp() });
    revalidatePath('/app/w', 'layout');
    const portalHost = process.env.PORTAL_HOST || process.env.PORTAL_BASE_DOMAIN;
    const base = portalHost ? `https://${portalHost}/${ws!.slug}` : `${appUrl()}/portal/${ws!.slug}`;
    return { link: `${base}?t=${r.token}`, expiresAt: r.expiresAt.toISOString() };
  });
}

export async function revokePortalLinkAction(input: { workspaceId: string; id: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), id: z.string().uuid() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await revokePortalAccess(db(), v.workspaceId, v.id);
    await writeAudit(db(), { action: 'portal.access_revoked', orgId: access.orgId, actorUserId: access.userId, targetType: 'portal_access', targetId: v.id, ip: await requestIp() });
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

/** Agency: set (or clear) the custom portal domain, then verify the CNAME. */
export async function customDomainAction(input: { workspaceId: string; domain: string; verify?: boolean }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), domain: z.string().max(253), verify: z.boolean().optional() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const target = process.env.PORTAL_CNAME_TARGET ?? 'cname.vercel-dns.com';
    if (v.verify) {
      const ok = await verifyCustomDomain(db(), v.workspaceId, target, (d) => dns.resolveCname(d));
      revalidatePath('/app/w', 'layout');
      return { domain: v.domain, verified: ok, target };
    }
    const d = await wrap(() => setCustomDomain(db(), access.orgId, v.workspaceId, v.domain || null));
    revalidatePath('/app/w', 'layout');
    return { domain: d, verified: false, target };
  });
}
