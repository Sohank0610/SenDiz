import 'server-only';
import { createHash } from 'node:crypto';
import { checkUploadedBytes, inspectMp4, isVideo, probeMp4, stripMp4Metadata, type ObjectStore } from '@sendiz/adapters';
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
export async function processUpload(db: DB, store: ObjectStore, asset: { id: string; r2Key: string; mime: string; bytes: number }): Promise<'clean' | 'rejected'> {
  const pending = and(eq(mediaAssets.id, asset.id), eq(mediaAssets.scanStatus, 'pending'));
  const reject = async (reason: string) => {
    await store.delete(asset.r2Key).catch(() => undefined);
    await db.update(mediaAssets).set({ scanStatus: 'rejected', rejectReason: reason }).where(pending);
    return 'rejected' as const;
  };
  if (isVideo(asset.mime)) {
    // The browser already removed the metadata from most videos: confirm that from the file's
    // index instead of downloading and storing the whole video again.
    const seen = await inspectMp4((from, length) => store.getRange(asset.r2Key, from, length), asset.bytes);
    const kind = seen && checkUploadedBytes(asset.mime, await store.getRange(asset.r2Key, 0, 64), asset.bytes);
    if (seen?.clean && kind?.ok) {
      await db.update(mediaAssets).set({ scanStatus: 'clean', mime: kind.mime, ...probeMp4(seen.index), rejectReason: null }).where(pending);
      return 'clean';
    }
  }
  // Loaded here, not at the top: if it were missing, only this step fails and the pages still work.
  const { default: sharp } = await import('sharp');
  const bytes = await store.get(asset.r2Key);
  const check = checkUploadedBytes(asset.mime, bytes.subarray(0, 64), bytes.byteLength);
  if (!check.ok) return reject(check.message);

  let out: Uint8Array = bytes;
  let size: { width: number | null; height: number | null; durationMs: number | null };
  if (isVideo(check.mime)) {
    const stripped = stripMp4Metadata(bytes);
    if (!stripped) return reject('This video file is damaged or incomplete. Export it again as MP4.');
    out = stripped;
    size = probeMp4(bytes);
  } else {
    try {
      // A photo our own page already resized has no metadata. Saving it again would only cost
      // quality, size and time, so check that it decodes and keep it.
      const meta = check.mime === 'image/jpeg' ? await sharp(bytes).metadata() : null;
      const plain = !!meta && !meta.exif && !meta.xmp && !meta.iptc && !meta.orientation && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
      if (plain) await sharp(bytes).resize(32).toBuffer();
      const img = sharp(bytes, { animated: check.mime === 'image/gif' || check.mime === 'image/webp' }).rotate();
      const r = plain ? { data: bytes, info: { width: meta.width, height: meta.height, pageHeight: undefined } } : await img.toFormat(check.mime.split('/')[1] as 'jpeg' | 'png' | 'gif' | 'webp', check.mime === 'image/jpeg' ? { quality: 90 } : {}).toBuffer({ resolveWithObject: true });
      out = plain ? bytes : new Uint8Array(r.data);
      size = { width: r.info.width, height: r.info.pageHeight ?? r.info.height, durationMs: null };
    } catch (e) {
      console.error('image could not be processed', (e as Error).message);
      return reject('This image could not be read. Save it again as JPG or PNG.');
    }
  }
  if (out !== bytes) await store.put(asset.r2Key, out, check.mime);
  await db
    .update(mediaAssets)
    .set({ scanStatus: 'clean', mime: check.mime, bytes: out.byteLength, ...size, sha256: createHash('sha256').update(out).digest('hex'), rejectReason: null })
    .where(pending);
  return 'clean';
}
