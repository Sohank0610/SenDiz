import { reports } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';
import { portalContext } from '@/lib/portal';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A portal client downloads one of THIS workspace's reports (short-lived presigned URL). */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const ctx = await portalContext(slug);
  if (!ctx || !/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse('Not found', { status: 404 });
  const [r] = await db().select().from(reports).where(and(eq(reports.id, id), eq(reports.workspaceId, ctx.workspace.id)));
  if (!r?.pdfPath) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(await objectStore().presignGet(r.pdfPath, 300), 302);
}
