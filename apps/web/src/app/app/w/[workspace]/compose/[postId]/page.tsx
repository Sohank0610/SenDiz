import { workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { notFound } from 'next/navigation';
import { ApprovalPanel } from '@/components/approvals/approval-panel';
import { Composer } from '@/components/composer/composer';
import { approvalPanelData } from '@/lib/approval-panel-data';
import { requireUser } from '@/lib/auth';
import { composerChannels, composerPost } from '@/lib/composer-data';
import { db } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';

export const metadata = { title: 'Edit post' };

export default async function EditPostPage({ params, searchParams }: { params: Promise<{ workspace: string; postId: string }>; searchParams: Promise<{ retry?: string }> }) {
  const user = await requireUser();
  const { workspace, postId } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(postId)) notFound();
  const { ws, access } = await loadWorkspace(user.id, workspace);
  const [chans, post, [w]] = await Promise.all([
    composerChannels(user.id, ws.id),
    composerPost(user.id, ws.id, postId, ws.timezone),
    db().select({ requireApproval: workspaces.requireApproval }).from(workspaces).where(eq(workspaces.id, ws.id)),
  ]);
  if (!post) notFound();
  const approval = await approvalPanelData(ws.orgId, ws.id, !!w?.requireApproval, postId);
  return (
    <>
      <Composer key={post.id} workspace={{ id: ws.id, slug: ws.slug, timezone: ws.timezone, primaryLanguage: ws.primaryLanguage }} channels={chans} canSchedule={access.workspaceRole === 'manager'} post={post} retryTargetId={sp.retry ?? null} initialLocal={post.scheduledLocal} />
      {approval && <ApprovalPanel workspaceId={ws.id} data={approval} role={access.workspaceRole} previewHref={`/app/w/${ws.slug}/compose/${postId}/preview`} />}
    </>
  );
}
