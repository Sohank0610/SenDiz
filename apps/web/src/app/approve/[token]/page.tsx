import { ApprovalLinkError, viewApproval } from '@sendiz/db';
import type { Metadata } from 'next';
import { buildPublicApproval } from '@/lib/approval-view';
import { db } from '@/lib/db';
import { ApprovalClient } from './approval-client';

export const metadata: Metadata = { title: 'Review posts', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

export default async function ApprovePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let view: Awaited<ReturnType<typeof viewApproval>> | null = null;
  let error = 'This approval link is not valid.';
  try {
    view = await viewApproval(db(), token);
  } catch (e) {
    if (e instanceof ApprovalLinkError) error = e.message;
  }
  if (!view) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-xl">Link not available</h1>
        <p className="text-muted-foreground">{error}</p>
      </main>
    );
  }
  // Password-protected links reveal nothing until the password is checked (server action).
  const data = view.needsPassword ? null : await buildPublicApproval(view);
  return <ApprovalClient token={token} initial={data} needsPassword={view.needsPassword} />;
}
