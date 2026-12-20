import 'server-only';
import { PLANS } from '@sendiz/billing';
import { diffWords, orgPlan, postTimeline, type DiffPart } from '@sendiz/db';
import { posts, profiles, reviewers } from '@sendiz/db/schema';
import { and, eq, inArray } from '@sendiz/db/orm';
import { db } from './db';

export interface ApprovalPanelData {
  postId: string;
  status: string;
  approved: boolean;
  requireApproval: boolean;
  clientApprovals: boolean;
  approvalDueAt: string | null;
  reviewers: { id: string; name: string; email: string | null; whatsapp: string | null; waReady: boolean; optedOut: boolean }[];
  comments: { who: string; body: string; at: string; source: string }[];
  requests: { channel: string; reviewer: string | null; sentAt: string; decision: string; version: number }[];
  versions: { version: number; at: string; diff: DiffPart[] | null }[];
}

/** Caller has already checked workspace access (loadWorkspace). */
export async function approvalPanelData(orgId: string, workspaceId: string, requireApproval: boolean, postId: string): Promise<ApprovalPanelData | null> {
  const d = db();
  const [p] = await d.select().from(posts).where(and(eq(posts.id, postId), eq(posts.workspaceId, workspaceId)));
  if (!p) return null;
  const [tl, rvs, { plan }] = await Promise.all([postTimeline(d, postId), d.select().from(reviewers).where(eq(reviewers.workspaceId, workspaceId)), orgPlan(d, orgId)]);
  const userIds = [...new Set(tl.comments.map((c) => c.authorUserId).filter((x): x is string => !!x))];
  const people = userIds.length ? await d.select({ id: profiles.userId, name: profiles.fullName, email: profiles.email }).from(profiles).where(inArray(profiles.userId, userIds)) : [];
  const versions = tl.versions.map((v, i) => {
    const text = (v.snapshot as { post?: { baseText?: string } }).post?.baseText ?? '';
    const older = tl.versions[i + 1];
    const before = older ? ((older.snapshot as { post?: { baseText?: string } }).post?.baseText ?? '') : null;
    return { version: v.version, at: v.createdAt.toISOString(), diff: before !== null && before !== text ? diffWords(before, text) : null };
  });
  return {
    postId,
    status: p.status,
    approved: p.approvedVersion !== null && p.approvedVersion === p.version,
    requireApproval,
    clientApprovals: ['link_whatsapp', 'everything'].includes(PLANS[plan].approvals),
    approvalDueAt: p.approvalDueAt?.toISOString() ?? null,
    reviewers: rvs.map((r) => ({ id: r.id, name: r.name, email: r.email, whatsapp: r.whatsappE164, waReady: !!r.whatsappE164 && !!r.whatsappConsentAt && !r.whatsappOptOutAt, optedOut: !!r.whatsappOptOutAt })),
    comments: tl.comments.map((c) => {
      const u = people.find((x) => x.id === c.authorUserId);
      const r = rvs.find((x) => x.id === c.authorReviewerId);
      return { who: r ? `${r.name} (client)` : (u?.name ?? u?.email ?? 'SenDiz'), body: c.body, at: c.createdAt.toISOString(), source: c.source };
    }),
    requests: tl.requests.map((r) => ({ channel: r.channel, reviewer: rvs.find((x) => x.id === r.reviewerId)?.name ?? null, sentAt: r.createdAt.toISOString(), decision: r.decision, version: r.version })),
    versions,
  };
}
