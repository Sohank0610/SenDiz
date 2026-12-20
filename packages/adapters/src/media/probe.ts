/**
 * Pure-JS MP4/MOV probe: duration from `mvhd` and frame size from the first video `tkhd`.
 * Enough for pre-flight checks without shelling out to ffprobe.
 */
export interface VideoProbe {
  durationMs: number | null;
  width: number | null;
  height: number | null;
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta']);

export function probeMp4(buf: Uint8Array): VideoProbe {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: VideoProbe = { durationMs: null, width: null, height: null };
  const walk = (start: number, end: number) => {
    let p = start;
    while (p + 8 <= end) {
      let size = view.getUint32(p);
      const type = String.fromCharCode(buf[p + 4]!, buf[p + 5]!, buf[p + 6]!, buf[p + 7]!);
      let header = 8;
      if (size === 1 && p + 16 <= end) {
        size = Number(view.getBigUint64(p + 8));
        header = 16;
      } else if (size === 0) size = end - p;
      if (size < header || p + size > end) break;
      const body = p + header;
      if (type === 'mvhd' && out.durationMs === null) {
        const v = buf[body]!;
        const timescale = v === 1 ? view.getUint32(body + 20) : view.getUint32(body + 12);
        const duration = v === 1 ? Number(view.getBigUint64(body + 24)) : view.getUint32(body + 16);
        if (timescale) out.durationMs = Math.round((duration / timescale) * 1000);
      } else if (type === 'tkhd' && out.width === null) {
        const w = view.getUint32(p + size - 8) / 65536;
        const h = view.getUint32(p + size - 4) / 65536;
        if (w > 0 && h > 0) {
          out.width = Math.round(w);
          out.height = Math.round(h);
        }
      } else if (CONTAINERS.has(type)) walk(body, p + size);
      p += size;
    }
  };
  walk(0, buf.byteLength);
  return out;
}
