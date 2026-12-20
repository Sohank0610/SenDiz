import { createServer, type Server } from 'node:net';
import { mediaAssets } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { scanAsset } from '../src/media';
import { harness, type Harness } from './harness';

// The standard EICAR antivirus test string (harmless by design).
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** A clamd stand-in that speaks the real INSTREAM protocol and flags the EICAR signature. */
let clamd: Server;
let port = 0;
beforeAll(async () => {
  clamd = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!buf.subarray(0, 10).toString().startsWith('zINSTREAM\0')) return;
      let p = 10;
      const parts: Buffer[] = [];
      while (p + 4 <= buf.length) {
        const n = buf.readUInt32BE(p);
        if (n === 0) {
          const data = Buffer.concat(parts).toString('latin1');
          sock.end(data.includes('EICAR-STANDARD-ANTIVIRUS-TEST-FILE') ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
          return;
        }
        if (p + 4 + n > buf.length) return;
        parts.push(buf.subarray(p + 4, p + 4 + n));
        p += 4 + n;
      }
    });
  });
  await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', () => r()));
  port = (clamd.address() as { port: number }).port;
});
afterAll(() => clamd.close());

let h: Harness;
afterEach(async () => h?.t.close());

async function upload(name: string, mime: string, body: Uint8Array) {
  const key = `media/${crypto.randomUUID()}`;
  await h.deps.store.put(key, body, mime);
  const [a] = await h.t.db.insert(mediaAssets).values({ orgId: h.orgId, workspaceId: h.workspaceId, r2Key: key, mime, bytes: body.byteLength, originalName: name, uploadedAt: new Date() }).returning();
  return a!;
}

describe('media pipeline (Phase 2 exit checks)', () => {
  it('rejects the EICAR test file and deletes it from storage', async () => {
    h = await harness();
    h.deps.clam = { host: '127.0.0.1', port };
    // EICAR appended to a valid PNG header so it passes the magic-byte check and reaches the scanner.
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
    const a = await upload('x.png', 'image/png', new Uint8Array(Buffer.concat([png, Buffer.from(EICAR)])));
    expect(await scanAsset(h.deps, a.id)).toBe('infected');
    const [row] = await h.t.db.select().from(mediaAssets).where(eq(mediaAssets.id, a.id));
    expect(row).toMatchObject({ scanStatus: 'infected', rejectReason: 'Virus scan found Eicar-Test-Signature' });
    expect(await h.deps.store.head(a.r2Key)).toBeNull();
  });

  it('rejects wrong magic bytes', async () => {
    h = await harness();
    h.deps.clam = { host: '127.0.0.1', port };
    const a = await upload('photo.png', 'image/png', new TextEncoder().encode('<?php echo shell_exec($_GET["c"]); ?> padding'));
    expect(await scanAsset(h.deps, a.id)).toBe('rejected');
    const [row] = await h.t.db.select().from(mediaAssets).where(eq(mediaAssets.id, a.id));
    expect(row!.rejectReason).toMatch(/not a supported image or video/);
  });

  it('strips EXIF/GPS from clean images and records dimensions', async () => {
    h = await harness();
    h.deps.clam = { host: '127.0.0.1', port };
    const jpeg = await sharp({ create: { width: 64, height: 32, channels: 3, background: '#c33' } })
      .jpeg()
      .withExif({ IFD0: { Artist: 'Secret Person' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 31/1 0/1' } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const a = await upload('cafe.jpg', 'image/jpeg', new Uint8Array(jpeg));
    expect(await scanAsset(h.deps, a.id)).toBe('clean');
    const cleaned = await h.deps.store.get(a.r2Key);
    const meta = await sharp(cleaned).metadata();
    expect(meta.exif).toBeUndefined();
    const [row] = await h.t.db.select().from(mediaAssets).where(eq(mediaAssets.id, a.id));
    expect(row).toMatchObject({ scanStatus: 'clean', width: 64, height: 32 });
    expect(row!.sha256).toMatch(/^[a-f0-9]{64}$/);
  });
});
