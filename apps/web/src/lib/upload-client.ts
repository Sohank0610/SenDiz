'use client';
import { completeUploadAction, createUploadAction } from '@/server/media';

/** Browser -> presigned PUT straight to R2 (the app server never proxies file bytes). */
export async function uploadFile(workspaceId: string, file: File): Promise<{ ok: true; assetId: string; scanStatus: 'clean' | 'pending'; previewUrl: string | null } | { ok: false; error: string }> {
  const created = await createUploadAction({ workspaceId, name: file.name, mime: file.type, bytes: file.size });
  if (!created.ok) return created;
  if (created.data.url.startsWith('memory://')) {
    return { ok: false, error: 'Media storage (R2) is not configured on this server.' };
  }
  const send = () => fetch(created.data.url, { method: 'PUT', headers: created.data.headers, body: file }).catch(() => null);
  let put = await send();
  if (!put?.ok) put = await send(); // one retry: mobile connections drop
  if (!put?.ok) return { ok: false, error: 'Upload failed. Check your connection and try again.' };
  const done = await completeUploadAction({ workspaceId, assetId: created.data.assetId });
  if (!done.ok) return done;
  return { ok: true, assetId: created.data.assetId, ...done.data };
}
