import { workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { Card } from '@sendiz/ui';
import { notFound } from 'next/navigation';
import { ApprovalClient } from '@/app/approve/[token]/approval-client';
import { buildPostPreview } from '@/lib/approval-view';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { loadWorkspace } from '@/lib/workspace';

export const metadata = { title: 'Client preview' };

/** What the client sees: the approval page and the WhatsApp message. Read only; nothing is sent. */
export default async function PreviewPage({ params }: { params: Promise<{ workspace: string; postId: string }> }) {
  const user = await requireUser();
  const { workspace, postId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(postId)) notFound();
  const { ws } = await loadWorkspace(user.id, workspace);
  const data = await buildPostPreview(ws.id, postId);
  if (!data) notFound();
  const [w] = await db().select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, ws.id));
  const preview = (data.items[0]?.baseText ?? '').replace(/\s+/g, ' ').slice(0, 300);
  return (
    <div className="grid gap-8 xl:grid-cols-[1fr_20rem]">
      <div className="-mx-4 overflow-hidden rounded-lg border md:mx-0">
        <ApprovalClient token="preview" initial={data} needsPassword={false} preview />
      </div>
      <aside className="flex flex-col gap-3">
        <h2 className="text-sm">On WhatsApp</h2>
        <p className="text-sm text-muted-foreground">Clients with WhatsApp get this message and can approve with one tap.</p>
        <Card className="flex flex-col gap-3 rounded-lg border-emerald/20 bg-[#0b1f17] p-4 text-sm">
          <p><span className="font-semibold">{w?.name}</span> wants your approval for a post:</p>
          <p className="whitespace-pre-wrap text-foreground/90">{preview}{preview.length >= 300 ? '…' : ''}</p>
          <p className="text-xs text-muted-foreground">Review everything here: (link)</p>
          <div className="grid grid-cols-2 gap-2 border-t border-white/10 pt-3 text-center text-[13px] font-semibold text-cyan">
            <span>Approve</span>
            <span>Request changes</span>
          </div>
        </Card>
      </aside>
    </div>
  );
}
