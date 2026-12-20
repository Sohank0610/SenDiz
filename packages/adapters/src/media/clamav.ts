/** Minimal clamd client (INSTREAM over TCP), per the clamd protocol docs. */
import { connect } from 'node:net';

export type ScanResult = { clean: true } | { clean: false; signature: string };

export async function clamScan(bytes: Uint8Array, opts: { host: string; port: number; timeoutMs?: number }): Promise<ScanResult> {
  return new Promise((resolve, reject) => {
    const sock = connect({ host: opts.host, port: opts.port });
    const chunks: Buffer[] = [];
    sock.setTimeout(opts.timeoutMs ?? 60_000, () => sock.destroy(new Error('clamd timeout')));
    sock.on('connect', () => {
      sock.write('zINSTREAM\0');
      const CHUNK = 64 * 1024;
      for (let i = 0; i < bytes.byteLength; i += CHUNK) {
        const part = bytes.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.byteLength);
        sock.write(len);
        sock.write(part);
      }
      sock.write(Buffer.alloc(4)); // zero-length chunk ends the stream
    });
    sock.on('data', (d) => chunks.push(d));
    sock.on('error', reject);
    sock.on('end', () => {
      const reply = Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim();
      if (/:\s*OK$/.test(reply)) return resolve({ clean: true });
      const found = reply.match(/:\s*(.+)\s+FOUND$/);
      if (found) return resolve({ clean: false, signature: found[1]! });
      reject(new Error(`Unexpected clamd reply: ${reply.slice(0, 200)}`));
    });
  });
}
