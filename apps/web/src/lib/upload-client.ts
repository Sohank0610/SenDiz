'use client';
import { completeUploadAction, createUploadAction } from '@/server/media';
import { prepareFile } from './prepare-file';

export type UploadResult = { ok: true; assetId: string; scanStatus: 'clean' | 'pending'; previewUrl: string | null } | { ok: false; error: string };

/** XMLHttpRequest, because fetch cannot report upload progress. */
function put(url: string, headers: Record<string, string>, body: File, onProgress?: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    x.onload = () => resolve(x.status >= 200 && x.status < 300);
    x.onerror = x.onabort = x.ontimeout = () => resolve(false);
    x.send(body);
  });
}

/** Browser -> presigned PUT straight to R2 (the app server never proxies file bytes). */
export async function uploadFile(workspaceId: string, original: File, onProgress?: (percent: number) => void): Promise<UploadResult> {
  const file = await prepareFile(original);
  const created = await createUploadAction({ workspaceId, name: file.name, mime: file.type, bytes: file.size });
  if (!created.ok) return created;
  const { url, headers, assetId } = created.data;
  if (url.startsWith('memory://')) return { ok: false, error: 'Media storage (R2) is not configured on this server.' };
  // One retry: mobile connections drop.
  if (!(await put(url, headers, file, onProgress)) && !(await put(url, headers, file, onProgress))) {
    return { ok: false, error: 'Upload failed. Check your connection and try again.' };
  }
  const done = await completeUploadAction({ workspaceId, assetId });
  if (!done.ok) return done;
  return { ok: true, assetId, ...done.data };
}

/** Uploads several files, three at a time. */
export async function uploadAll<T>(items: T[], one: (item: T) => Promise<void>, atOnce = 3): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await one(next);
  }));
}
