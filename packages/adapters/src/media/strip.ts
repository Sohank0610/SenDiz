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
