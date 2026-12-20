import { createApprovalRequest, decideApproval } from '@sendiz/db';
import { postTargets, workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { afterEach, describe, expect, it } from 'vitest';
import { processTarget } from '../src/publisher';
import { harness, type Harness } from './harness';

let h: Harness;
afterEach(async () => h?.t.close());

describe('approval gate in the worker (Phase 5 exit check)', () => {
  it('a post that requires approval cannot publish until approved, even if forced into the queue', async () => {
    h = await harness('linkedin');
    const postId = await h.newPost('Launch day!', h.clock.now); // scheduled before approval was required
    await h.t.db.update(workspaces).set({ requireApproval: true }).where(eq(workspaces.id, h.workspaceId));
    const [t] = await h.t.db.select().from(postTargets).where(eq(postTargets.postId, postId));
    expect(await processTarget(h.deps, t!.id)).toBe('skipped');
    expect(h.adapter.posts).toHaveLength(0);
    const [after] = await h.t.db.select().from(postTargets).where(eq(postTargets.id, t!.id));
    expect(after!.status).toBe('draft');
    expect(after!.lastErrorCode).toBe('APPROVAL_REQUIRED');

    // Client approves → scheduled again (ASAP, the chosen time has passed) → publishes.
    const { token } = await createApprovalRequest(h.t.db, { orgId: h.orgId, workspaceId: h.workspaceId, postIds: [postId], reviewerId: null, channel: 'link', sentBy: h.userId, now: h.clock.now });
    const r = await decideApproval(h.t.db, { token, decisions: [{ postId, decision: 'approved' }], via: 'link', now: h.clock.now });
    expect(r.results[0]!.outcome).toBe('scheduled');
    h.clock.advance(2 * 60_000);
    expect(await processTarget(h.deps, t!.id)).toBe('published');
    expect(h.adapter.posts).toHaveLength(1);
  });
});
