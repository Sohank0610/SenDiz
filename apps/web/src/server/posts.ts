'use server';
import { createPost, DomainError, QuotaError, retryTarget, schedulePost, unschedulePost, updatePost, xCreditsLeft, xCreditsMessage, xCreditsNeeded } from '@sendiz/db';
import { channels, posts, postTargets, timeSlots } from '@sendiz/db/schema';
import { and, eq, inArray, ne } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, run } from '@/lib/action';
import { db } from '@/lib/db';
import { localToUtc, nextFreeSlot, preflightPost, workspaceZone, type TargetIssues } from '@/lib/post-service';

const targetSchema = z.object({
  channelId: z.string().uuid(),
  text: z.string().max(70_000),
  thread: z.array(z.string().max(5_000)).max(24).nullable().optional(),
  mediaIds: z.array(z.string().uuid()).max(10).default([]),
  firstComment: z.string().max(3_000).nullable().optional(),
});

const saveSchema = z.object({
  workspaceId: z.string().uuid(),
  postId: z.string().uuid().nullable(),
  baseText: z.string().max(70_000),
  targets: z.array(targetSchema).max(50),
  utmCampaign: z.string().trim().max(100).optional(),
  evergreenEveryDays: z.number().int().min(7).max(365).nullable().optional(),
});

async function ownPost(workspaceId: string, postId: string) {
  const [p] = await db().select().from(posts).where(and(eq(posts.id, postId), eq(posts.workspaceId, workspaceId)));
  if (!p) throw new ActionError('Post not found.');
  return p;
}

const wrap = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof QuotaError) throw new ActionError(e.message, e.kind);
    if (e instanceof DomainError) throw new ActionError(e.message);
    throw e;
  }
};

/** Create or autosave a post (editors and up). */
export async function savePostAction(input: z.input<typeof saveSchema>) {
  return run(async () => {
    const v = saveSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const data = {
      workspaceId: v.workspaceId,
      baseText: v.baseText,
      targets: v.targets,
      utm: v.utmCampaign ? { campaign: v.utmCampaign } : null,
      evergreenEveryDays: v.evergreenEveryDays ?? null,
    };
    let postId = v.postId;
    if (postId) {
      await ownPost(v.workspaceId, postId);
      await wrap(() => updatePost(db(), postId!, data));
    } else {
      postId = await wrap(() => createPost(db(), { ...data, orgId: access.orgId, authorId: access.userId }));
    }
    return { postId, savedAt: new Date().toISOString() };
  });
}

/** Copy a published post into a new draft (same text, media and still-connected channels). */
export async function repostAction(input: { workspaceId: string; postId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const p = await ownPost(v.workspaceId, v.postId);
    if (p.status !== 'published') throw new ActionError('Only a published post can be reposted.');
    const targets = await db().select().from(postTargets).where(eq(postTargets.postId, p.id));
    const usable = targets.length
      ? await db().select({ id: channels.id }).from(channels).where(and(inArray(channels.id, targets.map((t) => t.channelId)), ne(channels.status, 'broken')))
      : [];
    const ids = new Set(usable.map((c) => c.id));
    const postId = await wrap(() =>
      createPost(db(), {
        orgId: access.orgId,
        workspaceId: v.workspaceId,
        authorId: access.userId,
        baseText: p.baseText,
        tags: p.tags,
        utm: p.utm as { campaign: string } | null,
        targets: targets.filter((t) => ids.has(t.channelId)).map((t) => ({ channelId: t.channelId, text: t.text, thread: t.thread as string[] | null, mediaIds: t.mediaIds, firstComment: t.firstComment })),
      }),
    );
    return { postId };
  });
}

/**
 * Schedule (managers). `local` is wall-clock time in the workspace zone ("now" = publish ASAP).
 * Pre-flight runs here; nothing is scheduled while any target has an issue.
 */
export async function schedulePostAction(input: { workspaceId: string; postId: string; local: string | 'now' }) {
  return run(async (): Promise<{ scheduledAt: string; warnings: string[]; pendingApproval?: boolean } | { issues: TargetIssues[] }> => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid(), local: z.string().max(25) }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await ownPost(v.workspaceId, v.postId);
    const tz = await workspaceZone(db(), v.workspaceId);
    const at = v.local === 'now' ? new Date() : localToUtc(v.local, tz);
    if (at.getTime() < Date.now() - 60_000) throw new ActionError('That time is in the past. Pick a future time or "Publish now".');
    const issues = await preflightPost(db(), v.postId, at);
    if (issues.length) return { issues };
    const outcome = await wrap(() => schedulePost(db(), v.postId, at, access.userId));
    revalidatePath(`/app/w`, 'layout');
    if (outcome === 'pending_approval') return { scheduledAt: at.toISOString(), warnings: [], pendingApproval: true };
    // X credits are charged at publish time; warn now, never block the other channels.
    const rows = await db()
      .select({ platform: channels.platform, meta: channels.meta, text: postTargets.text, thread: postTargets.thread })
      .from(postTargets)
      .innerJoin(channels, eq(channels.id, postTargets.channelId))
      .where(eq(postTargets.postId, v.postId));
    const needed = xCreditsNeeded(rows.map((r) => ({ platform: r.platform, text: r.text, thread: (r.thread as string[] | null) ?? null, ownKey: (r.meta as { ownKey?: boolean }).ownKey === true })));
    const warnings: string[] = [];
    if (needed > 0) {
      const left = await xCreditsLeft(db(), access.orgId);
      if (left < needed) warnings.push(`${xCreditsMessage(needed, left)} The X version will fail if credits are still short at publish time.`);
    }
    return { scheduledAt: at.toISOString(), warnings };
  });
}

/** Calendar drag-and-drop: move to an exact UTC instant computed from the drop target. */
export async function reschedulePostAction(input: { workspaceId: string; postId: string; local: string }) {
  return schedulePostAction(input);
}

export async function unschedulePostAction(input: { workspaceId: string; postId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await ownPost(v.workspaceId, v.postId);
    await unschedulePost(db(), v.postId);
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

/** "Fix and retry" from a failure alert. */
export async function retryTargetAction(input: { workspaceId: string; targetId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), targetId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const [t] = await db().select({ postId: postTargets.postId }).from(postTargets).where(eq(postTargets.id, v.targetId));
    if (!t) throw new ActionError('Not found.');
    await ownPost(v.workspaceId, t.postId);
    const issues = await preflightPost(db(), t.postId, new Date());
    const mine = issues.filter((i) => i.issues.length);
    if (mine.length) return { issues: mine };
    await wrap(() => retryTarget(db(), v.targetId));
    revalidatePath('/app/w', 'layout');
    return { retried: true as const };
  });
}

export async function deletePostAction(input: { workspaceId: string; postId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), postId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const p = await ownPost(v.workspaceId, v.postId);
    if (p.status === 'publishing') throw new ActionError('This post is publishing right now. Try again in a minute.');
    await db().delete(posts).where(eq(posts.id, v.postId));
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

export async function nextFreeSlotAction(input: { workspaceId: string }) {
  return run(async () => {
    const { workspaceId } = z.object({ workspaceId: z.string().uuid() }).parse(input);
    await guard({ workspaceId });
    const at = await nextFreeSlot(db(), workspaceId);
    return { at: at?.toISOString() ?? null };
  });
}

const slotSchema = z.object({ workspaceId: z.string().uuid(), weekday: z.number().int().min(0).max(6), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) });

export async function addSlotAction(input: z.input<typeof slotSchema>) {
  return run(async () => {
    const v = slotSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await db().insert(timeSlots).values({ orgId: access.orgId, workspaceId: v.workspaceId, weekday: v.weekday, localTime: v.time });
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

export async function removeSlotAction(input: { workspaceId: string; slotId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), slotId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    await db().delete(timeSlots).where(and(eq(timeSlots.id, v.slotId), eq(timeSlots.workspaceId, v.workspaceId)));
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}
