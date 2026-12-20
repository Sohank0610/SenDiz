import { randomBytes } from 'node:crypto';
import { MemoryStore } from '@sendiz/adapters';
import { channels, memberships, organizations, posts, postTargets, workspaces } from '@sendiz/db/schema';
import { createTestDb, type TestDb } from '@sendiz/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importCsv } from '../src/lib/csv-import';

let t: TestDb;
let ctx: Parameters<typeof importCsv>[0];

beforeAll(async () => {
  process.env.TOKEN_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
  t = await createTestDb();
  const userId = await t.createUser('u@example.test');
  const [org] = await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'pro' }).returning();
  await t.db.insert(memberships).values({ orgId: org!.id, userId, orgRole: 'owner' });
  const [ws] = await t.db.insert(workspaces).values({ orgId: org!.id, name: 'Cafe', slug: 'cafe', timezone: 'Asia/Kolkata' }).returning();
  await t.db.insert(channels).values([
    { orgId: org!.id, workspaceId: ws!.id, platform: 'x', externalId: '1', displayName: 'Cafe X' },
    { orgId: org!.id, workspaceId: ws!.id, platform: 'linkedin', externalId: '2', displayName: 'Cafe LinkedIn' },
  ]);
  ctx = { db: t.db, store: new MemoryStore(), orgId: org!.id, workspaceId: ws!.id, userId, timeZone: 'Asia/Kolkata', now: new Date('2027-01-01T00:00:00Z'), resolve: async () => ['10.0.0.1'] };
});
afterAll(() => t.close());

describe('CSV import (Phase 2 exit check)', () => {
  it('imports 200 rows in under 30 s with row-level errors', async () => {
    const lines = ['datetime,text,channels,media_url'];
    for (let i = 0; i < 200; i++) {
      const day = String(1 + (i % 28)).padStart(2, '0');
      if (i === 10) lines.push(`2027-02-${day} 25:99,"bad time",x,`);
      else if (i === 20) lines.push(`2027-02-${day} 10:00,"${'y'.repeat(300)}",x,`);
      else if (i === 30) lines.push(`2027-02-${day} 10:00,"hello",instagram,`);
      else if (i === 40) lines.push(`2026-06-01 10:00,"past",x,`);
      else if (i === 50) lines.push(`2027-02-${day} 10:00,"ssrf",x,https://169.254.169.254/latest/meta-data`);
      else lines.push(`2027-02-${day} ${String(8 + (i % 12)).padStart(2, '0')}:30,"Post number ${i} #Pune",${i % 2 ? 'all' : 'x'},`);
    }
    const started = performance.now();
    const r = await importCsv(ctx, lines.join('\n'));
    const ms = performance.now() - started;
    expect(ms).toBeLessThan(30_000);
    expect(r.imported).toBe(195);
    expect(r.errors.map((e) => e.row)).toEqual([11, 21, 31, 41, 51]);
    expect(r.errors[0]!.message).toMatch(/datetime/);
    expect(r.errors[1]!.message).toMatch(/Cafe X: This post is 300 characters; X allows 280/);
    expect(r.errors[2]!.message).toMatch(/Unknown channel: instagram/);
    expect(r.errors[3]!.message).toMatch(/past/);
    expect(r.errors[4]!.message).toMatch(/not allowed/);
    const scheduled = await t.db.select().from(posts);
    expect(scheduled.every((p) => p.status === 'scheduled')).toBe(true);
    const targets = await t.db.select().from(postTargets);
    expect(targets.length).toBe(195 + 100); // the 100 odd rows use "all" and go to both channels
    console.info(`csv import: 200 rows in ${Math.round(ms)} ms`);
  });

  it('reads times in the workspace zone (IST) and stores UTC', async () => {
    await importCsv(ctx, 'datetime,text,channels\n2027-03-10 09:00,"Morning chai",x');
    const [p] = (await t.db.select().from(posts)).filter((x) => x.baseText === 'Morning chai');
    expect(p!.scheduledAt!.toISOString()).toBe('2027-03-10T03:30:00.000Z');
  });

  it('rejects files over 200 rows and missing columns', async () => {
    const big = ['datetime,text,channels', ...Array.from({ length: 201 }, () => '2027-02-01 10:00,a,x')].join('\n');
    expect((await importCsv(ctx, big)).errors[0]!.message).toMatch(/up to 200 rows/);
    expect((await importCsv(ctx, 'when,text\n1,2')).errors[0]!.message).toMatch(/"datetime"/);
  });
});
