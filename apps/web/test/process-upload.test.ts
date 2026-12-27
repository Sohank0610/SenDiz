import { randomUUID } from 'node:crypto';
import { MemoryStore, probeMp4, stripMp4Metadata } from '@sendiz/adapters';
import { mediaAssets, organizations, workspaces } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { createTestDb, type TestDb } from '@sendiz/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { canProcessInline, processUpload } from '../src/lib/process-upload';

let t: TestDb;
let org = '';
let ws = '';
const store = new MemoryStore();
beforeAll(async () => {
  t = await createTestDb();
  org = (await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay' }).returning())[0]!.id;
  ws = (await t.db.insert(workspaces).values({ orgId: org, name: 'W', slug: 'w' }).returning())[0]!.id;
});
afterAll(() => t.close());

async function run(mime: string, body: Uint8Array) {
  const r2Key = `w/${randomUUID()}`;
  await store.put(r2Key, body, mime);
  const [a] = await t.db.insert(mediaAssets).values({ orgId: org, workspaceId: ws, r2Key, mime, bytes: body.byteLength, originalName: 'x' }).returning();
  const result = await processUpload(t.db, store, a!);
  const [row] = await t.db.select().from(mediaAssets).where(eq(mediaAssets.id, a!.id));
  return { result, row: row!, stored: result === 'clean' ? await store.get(r2Key) : null, head: await store.head(r2Key) };
}
const box = (type: string, ...body: Uint8Array[]) => {
  const b = Buffer.concat(body);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(b.length + 8);
  h.write(type, 4, 'latin1');
  return Buffer.concat([h, b]);
};
const text = (s: string) => Buffer.from(s, 'latin1');

it('a photo is ready at once, without its GPS data', async () => {
  const jpg = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } }).withExif({ IFD0: { Make: 'PhoneMaker' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '18/1 31/1 0/1' } }).jpeg().toBuffer();
  expect((await sharp(jpg).metadata()).exif).toBeTruthy();
  const r = await run('image/jpeg', new Uint8Array(jpg));
  expect(r).toMatchObject({ result: 'clean', row: { scanStatus: 'clean', width: 40, height: 20 } });
  expect((await sharp(Buffer.from(r.stored!)).metadata()).exif).toBeUndefined();
  expect(r.row.bytes).toBe(r.stored!.byteLength);
});

it('a video keeps its picture data and size but loses its location', async () => {
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(5000, 16);
  const mp4 = Buffer.concat([
    box('ftyp', text('isomiso2')),
    box('moov', box('mvhd', mvhd), box('trak', box('tkhd', Buffer.alloc(84)), box('udta', text('trackinfo'))), box('udta', box('\u00a9xyz', text('+18.5204+073.8567/')))),
    box('mdat', text('picture data')),
  ]);
  const r = await run('video/mp4', new Uint8Array(mp4));
  expect(r).toMatchObject({ result: 'clean', row: { scanStatus: 'clean', durationMs: 5000, bytes: mp4.length } });
  const s = Buffer.from(r.stored!).toString('latin1');
  expect(s).not.toContain('18.5204');
  expect(s).not.toContain('trackinfo');
  expect(s).toContain('picture data');
  expect(probeMp4(r.stored!).durationMs).toBe(5000);
});

it('a file the browser already cleaned is accepted without storing it again', async () => {
  const plain = new Uint8Array(await sharp({ create: { width: 60, height: 30, channels: 3, background: '#3c3' } }).jpeg({ quality: 70 }).toBuffer());
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(7000, 16);
  const video = stripMp4Metadata(new Uint8Array(Buffer.concat([box('ftyp', text('isomiso2')), box('mdat', text('picture data')), box('moov', box('mvhd', mvhd), box('udta', text('place')))])))!;
  const puts = vi.spyOn(store, 'put');
  const gets = vi.spyOn(store, 'get');
  const photo = await run('image/jpeg', plain);
  expect(photo.row).toMatchObject({ scanStatus: 'clean', width: 60, height: 30, bytes: plain.length });
  expect(puts).toHaveBeenCalledTimes(1); // the upload itself
  const ranges = vi.spyOn(store, 'getRange');
  const v = await run('video/mp4', video);
  expect(v.row).toMatchObject({ scanStatus: 'clean', durationMs: 7000, bytes: video.length });
  expect(puts).toHaveBeenCalledTimes(2);
  expect(ranges).toHaveBeenCalled();
  puts.mockRestore();
  gets.mockRestore();
  ranges.mockRestore();
});

it('refuses damaged and disguised files and removes them from storage', async () => {
  const cut = Buffer.concat([box('ftyp', text('isomiso2')), text('\0\0\xff\xffmoov')]);
  expect(await run('video/mp4', new Uint8Array(cut))).toMatchObject({ result: 'rejected', head: null });
  expect(await run('image/png', new Uint8Array(text('<html>not a picture</html>')))).toMatchObject({ result: 'rejected', head: null });
});

it('leaves very large and WebM videos to the worker', () => {
  expect(canProcessInline('video/mp4', 50e6)).toBe(true);
  expect(canProcessInline('video/mp4', 500e6)).toBe(false);
  expect(canProcessInline('video/webm', 1e6)).toBe(false);
});
