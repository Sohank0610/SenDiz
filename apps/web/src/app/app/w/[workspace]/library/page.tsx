import { withUser } from '@sendiz/db';
import { mediaAssets } from '@sendiz/db/schema';
import { desc, eq } from '@sendiz/db/orm';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';
import { loadWorkspace } from '@/lib/workspace';
import { Library } from '@/components/workspace/library';

export const metadata = { title: 'Library' };

export default async function LibraryPage({ params }: { params: Promise<{ workspace: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  const rows = await withUser(db(), user.id, (tx) => tx.select().from(mediaAssets).where(eq(mediaAssets.workspaceId, ws.id)).orderBy(desc(mediaAssets.createdAt)).limit(200));
  const items = await Promise.all(
    rows.map(async (m) => ({
      id: m.id,
      name: m.originalName ?? 'file',
      mime: m.mime,
      bytes: m.bytes,
      width: m.width,
      height: m.height,
      scanStatus: m.scanStatus,
      rejectReason: m.rejectReason,
      previewUrl: m.scanStatus === 'clean' ? await objectStore().presignGet(m.r2Key, 900).catch(() => null) : null,
    })),
  );
  return <Library workspaceId={ws.id} items={items} canEdit={access.workspaceRole !== 'viewer'} />;
}
