/**
 * Media pipeline job (spec Phase 2 step 4): real bytes are re-checked (magic bytes, size caps),
 * scanned by ClamAV, stripped of EXIF/GPS, and probed for dimensions/duration.
 * Infected or mismatched files are deleted from storage and marked so pre-flight blocks them.
 */
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { checkUploadedBytes, clamScan, isVideo, probeMp4, stripMp4Metadata } from '@sendiz/adapters';
import { mediaAssets } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import sharp from 'sharp';
import type { WorkerDeps } from './deps';

async function ffmpegStrip(input: Uint8Array, ext: string): Promise<Uint8Array | null> {
  // `-map_metadata -1` drops container metadata (incl. GPS); `-c copy` keeps the streams untouched.
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-map_metadata', '-1', '-c', 'copy', '-movflags', '+faststart+frag_keyframe+empty_moov', '-f', ext === 'webm' ? 'webm' : 'mp4', 'pipe:1']);
    const out: Buffer[] = [];
    p.stdout.on('data', (d) => out.push(d));
    p.on('error', () => resolve(null));
    p.on('close', (code) => resolve(code === 0 ? new Uint8Array(Buffer.concat(out)) : null));
    p.stdin.on('error', () => undefined);
    p.stdin.end(Buffer.from(input));
  });
}

export async function scanAsset(deps: WorkerDeps, assetId: string): Promise<'clean' | 'infected' | 'rejected' | 'skipped'> {
  const [a] = await deps.db.select().from(mediaAssets).where(eq(mediaAssets.id, assetId));
  if (!a || a.scanStatus !== 'pending' || !a.uploadedAt) return 'skipped';
  const reject = async (status: 'infected' | 'rejected', reason: string) => {
    await deps.store.delete(a.r2Key).catch(() => undefined);
    await deps.db.update(mediaAssets).set({ scanStatus: status, rejectReason: reason }).where(eq(mediaAssets.id, a.id));
    deps.log('media.blocked', { assetId, status, reason });
    return status;
  };

  const bytes = await deps.store.get(a.r2Key);
  const check = checkUploadedBytes(a.mime, bytes.subarray(0, 64), bytes.byteLength);
  if (!check.ok) return reject('rejected', check.message);

  if (deps.clam) {
    const result = await clamScan(bytes, deps.clam); // throws if clamd is down -> job retries, file stays pending
    if (!result.clean) return reject('infected', `Virus scan found ${result.signature}`);
  } else if (process.env.NODE_ENV === 'production') {
    throw new Error('CLAMAV_HOST is required in production; refusing to mark media clean without a scan');
  } else {
    deps.log('media.scan_skipped_dev', { assetId });
  }

  let cleaned: Uint8Array = bytes;
  let width: number | null = null;
  let height: number | null = null;
  let durationMs: number | null = null;
  if (!isVideo(check.mime)) {
    // rotate() bakes in EXIF orientation; sharp drops all metadata (EXIF/GPS/XMP) on output.
    const img = sharp(bytes, { animated: check.mime === 'image/gif' || check.mime === 'image/webp' }).rotate();
    const out = await img.toFormat(check.mime.split('/')[1] as 'jpeg' | 'png' | 'gif' | 'webp').toBuffer({ resolveWithObject: true });
    cleaned = new Uint8Array(out.data);
    width = out.info.width;
    height = out.info.pageHeight ?? out.info.height;
  } else {
    const probe = check.mime === 'video/webm' ? { durationMs: null, width: null, height: null } : probeMp4(bytes);
    ({ width, height, durationMs } = probe);
    // Without ffmpeg (a laptop), MP4/MOV metadata is blanked in place instead.
    const stripped = (await ffmpegStrip(bytes, check.mime === 'video/webm' ? 'webm' : 'mp4')) ?? (check.mime === 'video/webm' ? null : stripMp4Metadata(bytes));
    if (stripped) cleaned = stripped;
    else if (process.env.NODE_ENV === 'production') throw new Error('ffmpeg failed to strip video metadata');
    else deps.log('media.strip_skipped_dev', { assetId });
  }
  if (cleaned !== bytes) await deps.store.put(a.r2Key, cleaned, check.mime);
  await deps.db
    .update(mediaAssets)
    .set({ scanStatus: 'clean', mime: check.mime, bytes: cleaned.byteLength, width, height, durationMs, sha256: createHash('sha256').update(cleaned).digest('hex'), rejectReason: null })
    .where(eq(mediaAssets.id, a.id));
  return 'clean';
}
