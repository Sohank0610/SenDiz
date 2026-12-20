'use server';
import { ApprovalLinkError, checkApprovalPassword, decideApproval, DomainError, hashIp, notifyDecision, viewApproval, writeAudit } from '@sendiz/db';
import { z } from 'zod';
import { requestIp } from '@/lib/action';
import { appUrl } from '@/lib/approval-service';
import { buildPublicApproval, type PublicApproval } from '@/lib/approval-view';
import { db } from '@/lib/db';
import { limit } from '@/lib/security/rate-limit';

type Result<T> = { ok: true; data: T } | { ok: false; error: string; reason?: string };

const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

async function throttle(token: string): Promise<string | null> {
  const ip = await requestIp();
  const a = await limit('approve:ip', ip, 30, '1 m');
  const b = await limit('approve:token', token.slice(0, 12), 20, '1 m');
  return a.success && b.success ? null : 'Too many attempts. Wait a minute and try again.';
}

function fail(e: unknown): { ok: false; error: string; reason?: string } {
  if (e instanceof ApprovalLinkError) return { ok: false, error: e.message, reason: e.reason };
  if (e instanceof DomainError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: 'This approval link is not valid.', reason: 'invalid' };
  console.error('public approval error', e);
  return { ok: false, error: 'Something went wrong. Try again in a moment.' };
}

/** Unlock a password-protected link. */
export async function openApprovalAction(token: string, password: string): Promise<Result<PublicApproval>> {
  try {
    const t = tokenSchema.parse(token);
    const slow = await throttle(t);
    if (slow) return { ok: false, error: slow };
    await checkApprovalPassword(db(), t, z.string().max(100).parse(password));
    return { ok: true, data: await buildPublicApproval(await viewApproval(db(), t)) };
  } catch (e) {
    return fail(e);
  }
}

const decisionsSchema = z
  .array(z.object({ postId: z.string().uuid(), decision: z.enum(['approved', 'changes_requested']), comment: z.string().max(4000).optional().nullable() }))
  .min(1)
  .max(50);

/** Submit decisions. The link is consumed by the first successful submit. */
export async function decideApprovalAction(
  token: string,
  password: string | null,
  decisions: z.input<typeof decisionsSchema>,
): Promise<Result<{ approved: number; changes: number; stale: number }>> {
  try {
    const t = tokenSchema.parse(token);
    const slow = await throttle(t);
    if (slow) return { ok: false, error: slow };
    const ip = await requestIp();
    const r = await decideApproval(db(), { token: t, password, decisions: decisionsSchema.parse(decisions), via: 'link', ipHash: hashIp(ip) });
    await writeAudit(db(), { action: 'approval.decided', orgId: r.orgId, targetType: 'approval_request', targetId: r.requestId, meta: { results: r.results }, ip });
    await notifyDecision(db(), r, appUrl()).catch((e) => console.error('approval notify failed', (e as Error).message));
    return {
      ok: true,
      data: {
        approved: r.results.filter((x) => x.outcome === 'approved' || x.outcome === 'scheduled').length,
        changes: r.results.filter((x) => x.outcome === 'changes_requested').length,
        stale: r.results.filter((x) => x.outcome === 'stale').length,
      },
    };
  } catch (e) {
    return fail(e);
  }
}
