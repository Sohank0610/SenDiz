import { stripMp4Metadata } from '@sendiz/adapters/client';

/** Long side of a photo after shrinking: above what the social networks display. */
export const MAX_SIDE = 2048;
/** Under Bluesky's 1 MB photo limit, the strictest of the networks. */
export const TARGET_BYTES = 950_000;
const MAX_STRIP = 150 * 1024 * 1024;

export function fitWithin(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

const withExt = (name: string, ext: string) => `${name.replace(/\.[^.]+$/, '') || 'photo'}.${ext}`;

async function shrinkPhoto(file: File): Promise<File> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const size = fitWithin(bmp.width, bmp.height);
    if (file.type === 'image/jpeg' && file.size <= TARGET_BYTES && size.w === bmp.width) return file;
    const draw = (w: number, h: number, onWhite = true) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: file.type !== 'image/jpeg' })!;
      ctx.imageSmoothingQuality = 'high';
      if (onWhite) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.drawImage(bmp, 0, 0, w, h);
      return { c, ctx };
    };
    let { c, ctx } = draw(size.w, size.h, file.type === 'image/jpeg');
    if (file.type !== 'image/jpeg') {
      const px = ctx.getImageData(0, 0, size.w, size.h).data;
      let clear = false;
      for (let i = 3; i < px.length && !clear; i += 4) clear = px[i]! < 255;
      // Small pictures keep their transparency; large ones go on white, as the networks do anyway.
      if (clear && file.size <= TARGET_BYTES) return file;
    }
    if (file.type !== 'image/jpeg') ({ c, ctx } = draw(size.w, size.h));
    let best: Blob | null = null;
    for (const [quality, scale] of [[0.88, 1], [0.8, 1], [0.72, 1], [0.72, 0.75], [0.7, 0.55]] as const) {
      if (scale < 1) ({ c, ctx } = draw(Math.round(size.w * scale), Math.round(size.h * scale)));
      best = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality));
      if (!best || best.size <= TARGET_BYTES) break;
    }
    if (!best || (best.size >= file.size && file.type === 'image/jpeg')) return file;
    return new File([best], withExt(file.name, 'jpg'), { type: 'image/jpeg' });
  } finally {
    bmp.close();
  }
}

/**
 * Makes a file quicker to upload, in the browser: photos are resized and saved as JPG, and
 * MP4/MOV videos lose their metadata so the server need not rewrite them. Any problem returns
 * the original file; the server checks and cleans every upload either way.
 */
export async function prepareFile(file: File): Promise<File> {
  try {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return await shrinkPhoto(file);
    if (['video/mp4', 'video/quicktime'].includes(file.type) && file.size <= MAX_STRIP) {
      const clean = stripMp4Metadata(new Uint8Array(await file.arrayBuffer()));
      if (clean) return new File([clean], file.name, { type: file.type });
    }
  } catch {
    // e.g. a picture this browser cannot decode
  }
  return file;
}
