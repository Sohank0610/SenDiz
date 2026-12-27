'use server';
import { checkDeclaredUpload } from '@sendiz/adapters';
import { mediaAssets } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, run } from '@/lib/action';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';
import { canProcessInline, processUpload } from '@/lib/process-upload';
import { limit } from '@/lib/security/rate-limit';

const createSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().trim().min(1).max(200),
  mime: z.string().max(100),
  bytes: z.number().int().positive(),
});

/**
 * Step 1 of an upload: validate the declared type/extension/size, create a private object with a
 * random name, and return a presigned PUT bound to that type and size. The worker re-checks the
 * real bytes (magic bytes, ClamAV, EXIF strip) once the client confirms.
 */
export async function createUploadAction(input: z.input<typeof createSchema>) {
  return run(async () => {
    const v = createSchema.parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const rl = await limit('upload:user', access.userId, 60, '10 m');
    if (!rl.success) throw new ActionError('Too many uploads. Try again in a few minutes.');
    const check = checkDeclaredUpload(v.name, v.mime, v.bytes);
    if (!check.ok) throw new ActionError(check.message);
    const key = `w/${v.workspaceId}/${crypto.randomUUID()}`; // random name, no user input in the key
    const [row] = await db()
      .insert(mediaAssets)
      .values({ orgId: access.orgId, workspaceId: v.workspaceId, r2Key: key, mime: check.mime, bytes: v.bytes, originalName: v.name, uploadedBy: access.userId })
      .returning({ id: mediaAssets.id });
    const put = await objectStore().presignPut(key, check.mime, v.bytes, 600);
    return { assetId: row!.id, url: put.url, headers: put.headers };
  });
}

/** Step 2: the browser finished the PUT. Size is verified against storage, then the file is prepared here; the worker handles what is too big. */
export async function completeUploadAction(input: { workspaceId: string; assetId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), assetId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const [a] = await db().select().from(mediaAssets).where(and(eq(mediaAssets.id, v.assetId), eq(mediaAssets.workspaceId, v.workspaceId)));
    if (!a) throw new ActionError('Upload not found.');
    const head = await objectStore().head(a.r2Key);
    if (!head) throw new ActionError('The upload did not reach storage. Try again.');
    if (head.bytes !== a.bytes) {
      await objectStore().delete(a.r2Key);
      await db().update(mediaAssets).set({ scanStatus: 'rejected', rejectReason: 'Uploaded size did not match.' }).where(eq(mediaAssets.id, a.id));
      throw new ActionError('The uploaded file size did not match. Upload it again.');
    }
    let ready = false;
    if (canProcessInline(a.mime, a.bytes)) {
      try {
        ready = true;
        const status = await processUpload(db(), objectStore(), a);
        await db().update(mediaAssets).set({ uploadedAt: new Date() }).where(eq(mediaAssets.id, a.id));
        if (status === 'rejected') {
          const [r] = await db().select({ reason: mediaAssets.rejectReason }).from(mediaAssets).where(eq(mediaAssets.id, a.id));
          throw new ActionError(r?.reason ?? 'This file could not be used.');
        }
      } catch (e) {
        if (e instanceof ActionError) throw e;
        console.error('upload left for the worker', (e as Error).message);
        ready = false;
      }
    }
    if (!ready) {
      await db().update(mediaAssets).set({ uploadedAt: new Date() }).where(eq(mediaAssets.id, a.id));
      return { scanStatus: 'pending' as const, previewUrl: null };
    }
    return { scanStatus: 'clean' as const, previewUrl: await objectStore().presignGet(a.r2Key, 900) };
  });
}

export async function deleteMediaAction(input: { workspaceId: string; assetId: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), assetId: z.string().uuid() }).parse(input);
    await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'editor' });
    const [a] = await db().select().from(mediaAssets).where(and(eq(mediaAssets.id, v.assetId), eq(mediaAssets.workspaceId, v.workspaceId)));
    if (!a) throw new ActionError('Not found.');
    await objectStore().delete(a.r2Key).catch(() => undefined);
    await db().delete(mediaAssets).where(eq(mediaAssets.id, a.id));
    revalidatePath('/app', 'layout');
    return undefined;
  });
}

/** Poll scan results for files in the composer (signed preview URLs live <= 15 minutes). */
export async function mediaStatusAction(input: { workspaceId: string; ids: string[] }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), ids: z.array(z.string().uuid()).max(20) }).parse(input);
    await guard({ workspaceId: v.workspaceId });
    if (!v.ids.length) return [];
    const rows = await db().select().from(mediaAssets).where(eq(mediaAssets.workspaceId, v.workspaceId));
    const wanted = rows.filter((r) => v.ids.includes(r.id));
    return Promise.all(
      wanted.map(async (r) => ({
        id: r.id,
        mime: r.mime,
        bytes: r.bytes,
        scanStatus: r.scanStatus,
        rejectReason: r.rejectReason,
        previewUrl: r.scanStatus === 'clean' ? await objectStore().presignGet(r.r2Key, 900) : null,
      })),
    );
  });
}
