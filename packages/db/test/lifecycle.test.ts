import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runLifecycleEmails } from '../src/lifecycle';
import type { Mail } from '../src/notify';
import { memberships, organizations, profiles } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
const mails: Mail[] = [];
const mailer = async (m: Mail) => void mails.push(m);
const created = new Date('2027-01-10T00:00:00Z');
const day = (d: number) => new Date(created.getTime() + d * 86_400_000);

beforeAll(async () => {
  t = await createTestDb();
  const owner = await t.createUser('owner@example.test');
  await t.db.insert(profiles).values({ userId: owner, email: 'owner@example.test', fullName: 'Asha' }).onConflictDoUpdate({ target: profiles.userId, set: { fullName: 'Asha' } });
  const [org] = await t.db.insert(organizations).values({ name: 'A', slug: 'a', country: 'IN', currency: 'INR', billingProvider: 'razorpay', plan: 'free', trialEndsAt: day(14), createdAt: created }).returning();
  await t.db.insert(memberships).values({ orgId: org!.id, userId: owner, orgRole: 'owner' });
});
afterAll(async () => t?.close());

describe('lifecycle emails (Phase 5 step 7)', () => {
  it('sends each email once, at the right time', async () => {
    const run = (d: number) => runLifecycleEmails(t.db, day(d), { appUrl: 'https://sendiz.vercel.app', mailer });
    expect((await run(0.1)).welcome).toBe(1);
    expect((await run(0.5)).welcome).toBe(0); // never twice
    expect((await run(1.1)).connect_channel).toBe(1);
    expect((await run(3.1)).first_post).toBe(1);
    expect((await run(11.5)).trial_ending).toBe(1);
    expect((await run(12)).trial_ending).toBe(0);
    expect((await run(14.2)).trial_ended).toBe(1);
    expect(mails.map((m) => m.subject)).toEqual(['Welcome to SenDiz', 'Connect your first channel', 'Schedule your first post', 'Your Pro trial ends in 3 days', 'Your Pro trial has ended']);
    expect(mails[0]!.text).toContain('Hi Asha');
  });
});
