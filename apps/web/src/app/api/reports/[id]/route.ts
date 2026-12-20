import { reports } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { requireRole } from '@sendiz/db';
import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Workspace members download a report (5-minute signed URL). 404 for anyone else. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user || !/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse('Not found', { status: 404 });
  const [r] = await db().select().from(reports).where(eq(reports.id, id));
  if (!r?.pdfPath) return new NextResponse('Not found', { status: 404 });
  try {
    await requireRole(db(), { userId: user.id, workspaceId: r.workspaceId, minWorkspaceRole: 'viewer' });
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }
  return NextResponse.redirect(await objectStore().presignGet(r.pdfPath, 300), 302);
}
