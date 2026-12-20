/** File-type detection from content ("magic bytes"), never from the name or client MIME. */
export type SniffedType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | 'video/mp4' | 'video/quicktime' | 'video/webm';

const startsWith = (b: Uint8Array, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

export function sniff(b: Uint8Array): SniffedType | null {
  if (b.length < 12) return null;
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(b, 4, 8) === 'ftyp') return ascii(b, 8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4';
  if (startsWith(b, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  return null;
}

export const ALLOWED_UPLOADS: Record<SniffedType, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'video/mp4': ['mp4', 'm4v'],
  'video/quicktime': ['mov'],
  'video/webm': ['webm'],
};

/** Upload size caps (spec B9). */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

export const isVideo = (mime: string) => mime.startsWith('video/');

export function maxBytesFor(mime: string): number {
  return isVideo(mime) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
}

export type UploadCheck = { ok: true; mime: SniffedType } | { ok: false; code: string; message: string };

/** Pre-upload check of the declared name/type/size (the worker re-checks real bytes later). */
export function checkDeclaredUpload(name: string, mime: string, bytes: number): UploadCheck {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const allowed = ALLOWED_UPLOADS[mime as SniffedType];
  if (!allowed) return { ok: false, code: 'TYPE_NOT_ALLOWED', message: 'Upload a JPG, PNG, GIF, WebP, MP4, MOV or WebM file.' };
  if (!allowed.includes(ext)) return { ok: false, code: 'EXTENSION_MISMATCH', message: `The file extension .${ext} doesn't match ${mime}.` };
  if (bytes <= 0) return { ok: false, code: 'EMPTY', message: 'The file is empty.' };
  const cap = maxBytesFor(mime);
  if (bytes > cap) return { ok: false, code: 'TOO_LARGE', message: `Files of this type can be at most ${Math.round(cap / 1024 / 1024)} MB.` };
  return { ok: true, mime: mime as SniffedType };
}

/** Post-upload check of the actual bytes against the declared type and caps. */
export function checkUploadedBytes(declaredMime: string, head: Uint8Array, actualBytes: number): UploadCheck {
  const real = sniff(head);
  if (!real) return { ok: false, code: 'UNKNOWN_CONTENT', message: 'The file content is not a supported image or video.' };
  const sameFamily = real === declaredMime || (declaredMime === 'video/mp4' && real === 'video/quicktime') || (declaredMime === 'video/quicktime' && real === 'video/mp4');
  if (!sameFamily) return { ok: false, code: 'MAGIC_MISMATCH', message: `The file says it is ${declaredMime} but its content is ${real}.` };
  if (actualBytes > maxBytesFor(real)) return { ok: false, code: 'TOO_LARGE', message: 'The uploaded file is larger than allowed.' };
  return { ok: true, mime: real };
}
