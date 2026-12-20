import 'server-only';
import { requireRole, type WorkspaceAccess } from '@sendiz/db';
import { notFound } from 'next/navigation';
import { db } from './db';
import { getCurrentOrg, listMyWorkspaces, type MyWorkspace } from './tenancy';

/** Resolve /app/w/[slug] inside the current org; 404 if not visible to this user. */
export async function loadWorkspace(userId: string, slug: string): Promise<{ ws: MyWorkspace; access: WorkspaceAccess }> {
  const org = await getCurrentOrg(userId);
  if (!org) notFound();
  const ws = (await listMyWorkspaces(userId, org.id)).find((w) => w.slug === slug);
  if (!ws) notFound();
  const access = await requireRole(db(), { userId, workspaceId: ws.id }).catch(() => notFound());
  return { ws, access };
}
