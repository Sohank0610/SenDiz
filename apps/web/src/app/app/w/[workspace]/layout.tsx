import { requireUser } from '@/lib/auth';
import { loadWorkspace } from '@/lib/workspace';
import { WorkspaceTabs } from '@/components/workspace/workspace-tabs';

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ workspace: string }> }) {
  const user = await requireUser();
  const { workspace } = await params;
  const { ws, access } = await loadWorkspace(user.id, workspace);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{ws.name}</h1>
        <span className="text-xs text-muted-foreground">Times shown in {ws.timezone}</span>
      </div>
      <WorkspaceTabs slug={ws.slug} canManage={access.workspaceRole === 'manager'} />
      {children}
    </div>
  );
}
