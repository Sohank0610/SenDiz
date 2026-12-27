/**
 * Removes metadata (location, device, titles) from MP4/MOV without re-encoding or ffmpeg: the
 * `udta` and `meta` boxes of the movie and its tracks become `free` boxes filled with zeros.
 * Sizes don't change, so every offset in the file stays valid. Returns null if it isn't parseable.
 */
export function stripMp4Metadata(input: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const buf = new Uint8Array(input); // copy
  const view = new DataView(buf.buffer);
  let sawMovie = false;
  const walk = (start: number, end: number, inMovie: boolean): boolean => {
    let p = start;
    while (p + 8 <= end) {
      let size = view.getUint32(p);
      let header = 8;
      const type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
      if (size === 1) {
        if (p + 16 > end) return false;
        size = Number(view.getBigUint64(p + 8));
        header = 16;
      } else if (size === 0) size = end - p;
      if (size < header || p + size > end) return false;
      if (type === 'moov' || (inMovie && type === 'trak')) {
        sawMovie = true;
        if (!walk(p + header, p + size, true)) return false;
      } else if (type === 'udta' || type === 'meta') {
        buf.set([0x66, 0x72, 0x65, 0x65], p + 4); // "free"
        buf.fill(0, p + header, p + size);
      }
      p += size;
    }
    return true;
  };
  return walk(0, buf.byteLength, false) && sawMovie ? buf : null;
}

/**
 * Checks a stored MP4/MOV by reading only its box headers and movie index, not the picture data.
 * `clean` is true when there is nothing for stripMp4Metadata to remove. Null if not parseable.
 */
export async function inspectMp4(read: (from: number, length: number) => Promise<Uint8Array>, total: number): Promise<{ clean: boolean; index: Uint8Array } | null> {
  let index: Uint8Array | null = null;
  let clean = true;
  let p = 0;
  for (let i = 0; p + 8 <= total; i++) {
    if (i >= 64) return null;
    const head = await read(p, Math.min(16, total - p));
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const type = String.fromCharCode(...head.subarray(4, 8));
    let size = view.getUint32(0);
    if (size === 1) {
      if (head.length < 16) return null;
      size = Number(view.getBigUint64(8));
    } else if (size === 0) size = total - p;
    if (size < 8 || p + size > total) return null;
    if (type === 'udta' || type === 'meta') clean = false;
    if (type === 'moov') {
      if (size > 32 * 1024 * 1024) return null;
      index = await read(p, size);
      const stripped = stripMp4Metadata(index);
      if (!stripped) return null;
      if (stripped.some((b, k) => b !== index![k])) clean = false;
    }
    p += size;
  }
  return index ? { clean, index } : null;
}
