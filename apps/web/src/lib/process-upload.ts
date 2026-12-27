import 'server-only';
import { createHash } from 'node:crypto';
import { checkUploadedBytes, isVideo, probeMp4, stripMp4Metadata, type ObjectStore } from '@sendiz/adapters';
import type { DB } from '@sendiz/db';
import { mediaAssets } from '@sendiz/db/schema';
import { and, eq } from '@sendiz/db/orm';

/** Larger videos (and WebM) are left to the worker, which streams them through ffmpeg. */
export const MAX_INLINE_VIDEO = 150 * 1024 * 1024;

export const canProcessInline = (mime: string, bytes: number) => (isVideo(mime) ? mime !== 'video/webm' && bytes <= MAX_INLINE_VIDEO : true);

/**
 * Makes an upload usable right away: checks the real content, re-encodes images (which drops
 * EXIF/GPS and anything appended to the file) and blanks video metadata. No virus scanner runs
 * here; that needs ClamAV on the worker.
 */
export async function processUpload(db: DB, store: ObjectStore, asset: { id: string; r2Key: string; mime: string }): Promise<'clean' | 'rejected'> {
  const pending = and(eq(mediaAssets.id, asset.id), eq(mediaAssets.scanStatus, 'pending'));
  const reject = async (reason: string) => {
    await store.delete(asset.r2Key).catch(() => undefined);
    await db.update(mediaAssets).set({ scanStatus: 'rejected', rejectReason: reason }).where(pending);
    return 'rejected' as const;
  };
  // Loaded here, not at the top: if it were missing, only this step fails and the pages still work.
  const { default: sharp } = await import('sharp');
  const bytes = await store.get(asset.r2Key);
  const check = checkUploadedBytes(asset.mime, bytes.subarray(0, 64), bytes.byteLength);
  if (!check.ok) return reject(check.message);

  let out: Uint8Array;
  let size: { width: number | null; height: number | null; durationMs: number | null };
  if (isVideo(check.mime)) {
    const stripped = stripMp4Metadata(bytes);
    if (!stripped) return reject('This video file is damaged or incomplete. Export it again as MP4.');
    out = stripped;
    size = probeMp4(bytes);
  } else {
    try {
      const img = sharp(bytes, { animated: check.mime === 'image/gif' || check.mime === 'image/webp' }).rotate();
      const r = await img.toFormat(check.mime.split('/')[1] as 'jpeg' | 'png' | 'gif' | 'webp', check.mime === 'image/jpeg' ? { quality: 90 } : {}).toBuffer({ resolveWithObject: true });
      out = new Uint8Array(r.data);
      size = { width: r.info.width, height: r.info.pageHeight ?? r.info.height, durationMs: null };
    } catch (e) {
      console.error('image could not be processed', (e as Error).message);
      return reject('This image could not be read. Save it again as JPG or PNG.');
    }
  }
  await store.put(asset.r2Key, out, check.mime);
  await db
    .update(mediaAssets)
    .set({ scanStatus: 'clean', mime: check.mime, bytes: out.byteLength, ...size, sha256: createHash('sha256').update(out).digest('hex'), rejectReason: null })
    .where(pending);
  return 'clean';
}
