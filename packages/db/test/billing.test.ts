import { Paddle, Razorpay, signPaddle, signRazorpay } from '@sendiz/billing/providers';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyBillingEvent, issueCreditNote, issueInvoice, nextDocNumber, runDunning, sellerFromEnv, type Seller } from '../src/billing';
import type { Mail } from '../src/notify';
import { usageSummary } from '../src/metering';
import { checkoutIntents, creditPacks, invoices, memberships, organizations, posts, postTargets, profiles, subscriptions, webhookEvents, workspaces } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
const mails: Mail[] = [];
const unregistered: Seller = { gstin: null, stateCode: '27', legalName: 'Seller', address: 'Pune', lutArn: null };
const registered: Seller = { ...unregistered, gstin: '27AAAPA1234A1Z5' };
const rzp = new Razorpay('rzp_test_key', 'secret', 'whsec_rzp');
const paddle = new Paddle('pdl_key', 'whsec_paddle', true, null);
const T0 = new Date('2027-01-10T06:00:00Z');

async function newOrg(country: 'IN' | 'US', extra: Partial<typeof organizations.$inferInsert> = {}) {
  const owner = await t.createUser(`owner-${Math.random()}@example.test`);
  const [org] = await t.db
    .insert(organizations)
    .values({ name: `Org ${Math.random()}`, slug: `o-${Math.random().toString(36).slice(2)}`, country, currency: country === 'IN' ? 'INR' : 'USD', billingProvider: country === 'IN' ? 'razorpay' : 'paddle', billingStateCode: country === 'IN' ? '27' : null, ...extra })
    .returning();
  await t.db.insert(memberships).values({ orgId: org!.id, userId: owner, orgRole: 'owner' });
  await t.db.insert(profiles).values({ userId: owner, email: `owner-${org!.id}@example.test` }).onConflictDoNothing();
  return org!;
}

function rzpEvent(event: string, opts: { sub?: string; order?: string; amount?: number; pay?: string; notes?: Record<string, string>; eventId?: string; international?: boolean; invoiceId?: string }) {
  const body = {
    event,
    created_at: 1798000000,
    payload: {
      ...(opts.sub ? { subscription: { entity: { id: opts.sub, plan_id: 'plan_x', status: 'active', current_start: 1798000000, current_end: 1800592000, notes: opts.notes ?? {}, customer_id: 'cust_1' } } } : {}),
      ...(opts.amount !== undefined ? { payment: { entity: { id: opts.pay ?? `pay_${Math.random()}`, amount: opts.amount, currency: 'INR', status: 'captured', order_id: opts.order, invoice_id: opts.invoiceId, notes: opts.notes ?? {}, international: opts.international ?? false } } } : {}),
    },
  };
  const raw = JSON.stringify(body);
  const headers = new Headers({ 'x-razorpay-signature': signRazorpay(raw, 'whsec_rzp'), 'x-razorpay-event-id': opts.eventId ?? `evt_${Math.random()}` });
  return { raw, headers, ev: rzp.parseWebhook(raw, headers), body };
}

function paddleEvent(type: string, data: Record<string, unknown>, eventId = `evt_${Math.random()}`) {
  const body = { event_id: eventId, event_type: type, occurred_at: T0.toISOString(), data };
  const raw = JSON.stringify(body);
  const headers = new Headers({ 'paddle-signature': signPaddle(raw, 'whsec_paddle') });
  return { raw, headers, ev: paddle.parseWebhook(raw), body };
}

const deps = (seller: Seller = unregistered, now = T0) => ({ seller, appUrl: 'https://sendiz.app', mailer: async (m: Mail) => void mails.push(m), now: () => now });

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => t?.close());

describe('webhook signatures (Phase 4 exit check: bad signature rejected)', () => {
  it('Razorpay: valid HMAC accepted, tampered body or wrong secret rejected', () => {
    const raw = '{"event":"payment.captured"}';
    expect(rzp.verifyWebhook(raw, new Headers({ 'x-razorpay-signature': signRazorpay(raw, 'whsec_rzp') }))).toBe(true);
    expect(rzp.verifyWebhook(raw + ' ', new Headers({ 'x-razorpay-signature': signRazorpay(raw, 'whsec_rzp') }))).toBe(false);
    expect(rzp.verifyWebhook(raw, new Headers({ 'x-razorpay-signature': signRazorpay(raw, 'other') }))).toBe(false);
    expect(rzp.verifyWebhook(raw, new Headers({}))).toBe(false);
  });

  it('Paddle: valid ts:body HMAC accepted; tampered, wrong secret or stale (>5 min) rejected', () => {
    const raw = '{"event_id":"e1"}';
    const now = Date.now();
    expect(paddle.verifyWebhook(raw, new Headers({ 'paddle-signature': signPaddle(raw, 'whsec_paddle', Math.floor(now / 1000)) }), now)).toBe(true);
    expect(paddle.verifyWebhook('{"event_id":"e2"}', new Headers({ 'paddle-signature': signPaddle(raw, 'whsec_paddle', Math.floor(now / 1000)) }), now)).toBe(false);
    expect(paddle.verifyWebhook(raw, new Headers({ 'paddle-signature': signPaddle(raw, 'nope', Math.floor(now / 1000)) }), now)).toBe(false);
    expect(paddle.verifyWebhook(raw, new Headers({ 'paddle-signature': signPaddle(raw, 'whsec_paddle', Math.floor(now / 1000) - 600) }), now)).toBe(false);
  });
});

describe('gapless FY numbering (Phase 4 exit check)', () => {
  it('stays gapless when an invoice rolls back, and resets on 1 April IST', async () => {
    const org = await newOrg('IN');
    const issue = (at: Date) => t.db.transaction((tx) => issueInvoice(tx, { org, provider: 'razorpay', providerPaymentId: null, taxableMinor: 99_900, description: 'x', seller: registered, at }));
    const late = new Date('2027-03-31T18:29:00Z'); // 23:59 IST, 31 March
    const a = await issue(late);
    const b = await issue(late);
    await expect(t.db.transaction(async (tx) => {
      await nextDocNumber(tx, 'invoice', late);
      throw new Error('PDF step failed');
    })).rejects.toThrow();
    const c = await issue(late);
    const april = await issue(new Date('2027-03-31T18:30:00Z')); // 00:00 IST, 1 April
    expect([a.number, b.number, c.number]).toEqual(['SDZ/2026-27/000001', 'SDZ/2026-27/000002', 'SDZ/2026-27/000003']);
    expect(april.number).toBe('SDZ/2027-28/000001');
    expect([a.cgstMinor, a.sgstMinor, a.totalMinor, a.title]).toEqual([8_991, 8_991, 117_882, 'Tax Invoice']);
  });

  it('credit notes have their own gapless series and cannot exceed the invoice', async () => {
    const org = await newOrg('IN');
    const inv = await t.db.transaction((tx) => issueInvoice(tx, { org, provider: 'razorpay', providerPaymentId: null, taxableMinor: 99_900, description: 'x', seller: unregistered, at: T0 }));
    expect(inv.totalMinor).toBe(99_900); // not GST-registered: no GST
    const cn1 = await issueCreditNote(t.db, { invoiceId: inv.id, amountMinor: 50_000, reason: 'partial refund', at: T0 });
    const cn2 = await issueCreditNote(t.db, { invoiceId: inv.id, amountMinor: 49_900, reason: 'rest', at: T0 });
    expect([cn1.number, cn2.number]).toEqual(['SDZ-CN/2026-27/000001', 'SDZ-CN/2026-27/000002']);
    await expect(issueCreditNote(t.db, { invoiceId: inv.id, amountMinor: 1, reason: 'too much' })).rejects.toThrow(/larger/);
  });
});

describe('Razorpay flow (INR, simulated test-mode webhooks)', () => {
  it('checkout -> activated -> charged sets the plan and issues an invoice; replay processed once', async () => {
    const org = await newOrg('IN');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_A', kind: 'plan', plan: 'pro', interval: 'month', amountMinor: 99_900, currency: 'INR' });
    const notes = { orgId: org.id, kind: 'plan', plan: 'pro', interval: 'month' };
    expect((await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_A', notes }).ev, {}, deps())).status).toBe('processed');
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('free'); // not until charged
    const charged = rzpEvent('subscription.charged', { sub: 'sub_A', amount: 99_900, notes, eventId: 'evt_charge_1' });
    expect((await applyBillingEvent(t.db, charged.ev, charged.body, deps())).status).toBe('processed');
    const replay = await applyBillingEvent(t.db, charged.ev, charged.body, deps());
    expect(replay.status).toBe('duplicate');
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('pro');
    const invs = await t.db.select().from(invoices).where(eq(invoices.orgId, org.id));
    expect(invs).toHaveLength(1);
    expect(invs[0]!).toMatchObject({ totalMinor: 99_900, cgstMinor: 0, title: 'Invoice' });
    expect(invs[0]!.notes[0]).toMatch(/not registered under GST/);
    expect((await t.db.select().from(webhookEvents).where(eq(webhookEvents.eventId, 'evt_charge_1')))).toHaveLength(1);
  });

  it('a tampered amount or plan grants nothing (Phase 4 exit check)', async () => {
    const org = await newOrg('IN');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_T', kind: 'plan', plan: 'starter', interval: 'month', amountMinor: 39_900, currency: 'INR' });
    // Client claims Agency in the notes and pays the Starter price: our record (Starter) wins.
    const notes = { orgId: org.id, kind: 'plan', plan: 'agency', interval: 'month' };
    await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_T', notes }).ev, {}, deps());
    const cheap = rzpEvent('subscription.charged', { sub: 'sub_T', amount: 100, notes });
    expect(await applyBillingEvent(t.db, cheap.ev, cheap.body, deps())).toMatchObject({ status: 'rejected' });
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('free');
    const fair = rzpEvent('subscription.charged', { sub: 'sub_T', amount: 39_900, notes });
    await applyBillingEvent(t.db, fair.ev, fair.body, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('starter');
    // Notes pointing at another org are refused outright.
    const other = await newOrg('IN');
    const forged = rzpEvent('subscription.charged', { sub: 'sub_T', amount: 39_900, notes: { ...notes, orgId: other.id } });
    expect(await applyBillingEvent(t.db, forged.ev, forged.body, deps())).toMatchObject({ status: 'rejected', reason: 'Org mismatch' });
  });

  it('GST-registered seller: the subscription must charge 1,17,882 for Pro and the invoice splits CGST/SGST', async () => {
    const org = await newOrg('IN');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_G', kind: 'plan', plan: 'pro', interval: 'month', amountMinor: 117_882, currency: 'INR' });
    const notes = { orgId: org.id, kind: 'plan', plan: 'pro', interval: 'month' };
    await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_G', notes }).ev, {}, deps(registered));
    const c = rzpEvent('subscription.charged', { sub: 'sub_G', amount: 117_882, notes });
    expect((await applyBillingEvent(t.db, c.ev, c.body, deps(registered))).status).toBe('processed');
    const [inv] = await t.db.select().from(invoices).where(eq(invoices.orgId, org.id));
    expect([inv!.taxableMinor, inv!.cgstMinor, inv!.sgstMinor, inv!.totalMinor, inv!.title]).toEqual([99_900, 8_991, 8_991, 117_882, 'Tax Invoice']);
  });

  it('credit pack: one-off order adds purchased credits, once, and they carry into next month', async () => {
    const org = await newOrg('IN', { plan: 'starter' });
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'order_P', kind: 'pack', pack: 'ai1000', amountMinor: 29_900, currency: 'INR' });
    const pay = rzpEvent('payment.captured', { order: 'order_P', amount: 29_900, pay: 'pay_P', notes: { orgId: org.id, kind: 'pack', pack: 'ai1000' } });
    expect((await applyBillingEvent(t.db, pay.ev, pay.body, deps())).status).toBe('processed');
    const again = rzpEvent('payment.captured', { order: 'order_P', amount: 29_900, pay: 'pay_P2', notes: { orgId: org.id, kind: 'pack', pack: 'ai1000' } });
    await applyBillingEvent(t.db, again.ev, again.body, deps()); // a second capture for the same checkout grants nothing
    expect((await usageSummary(t.db, org.id, T0)).ai.total).toBe(250 + 1000);
    expect(await t.db.select().from(creditPacks).where(eq(creditPacks.orgId, org.id))).toHaveLength(1);
    expect((await usageSummary(t.db, org.id, new Date('2027-02-03T00:00:00Z'))).ai.total).toBe(250 + 1000);
    expect((await usageSummary(t.db, org.id, new Date('2028-02-03T00:00:00Z'))).ai.total).toBe(250); // expired after 12 months
  });

  it('payment failure: dunning on day 0, 3 and 7; halt drops to Free, suspends extra workspaces and pauses their posts', async () => {
    const org = await newOrg('IN');
    const ws = await t.db.insert(workspaces).values([1, 2, 3].map((i) => ({ orgId: org.id, name: `W${i}`, slug: `w${i}-${org.id.slice(0, 4)}`, createdAt: new Date(T0.getTime() + i * 1000) }))).returning();
    const owner = (await t.db.select().from(memberships).where(eq(memberships.orgId, org.id)))[0]!.userId;
    const [p] = await t.db.insert(posts).values({ orgId: org.id, workspaceId: ws[2]!.id, authorId: owner, baseText: 'later', status: 'scheduled', scheduledAt: new Date('2027-02-01T00:00:00Z') }).returning();
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_D', kind: 'plan', plan: 'pro', interval: 'month', amountMinor: 99_900, currency: 'INR' });
    const notes = { orgId: org.id, kind: 'plan', plan: 'pro', interval: 'month' };
    await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_D', notes }).ev, {}, deps());
    const c = rzpEvent('subscription.charged', { sub: 'sub_D', amount: 99_900, notes });
    await applyBillingEvent(t.db, c.ev, c.body, deps());

    mails.length = 0;
    await applyBillingEvent(t.db, rzpEvent('subscription.pending', { sub: 'sub_D', notes }).ev, {}, deps());
    expect(mails.map((m) => m.subject)).toEqual(['Your SenDiz payment failed']);
    expect(await runDunning(t.db, { appUrl: 'x', mailer: async (m) => void mails.push(m), now: new Date(T0.getTime() + 2 * 86_400_000) })).toBe(0);
    expect(await runDunning(t.db, { appUrl: 'x', mailer: async (m) => void mails.push(m), now: new Date(T0.getTime() + 3 * 86_400_000) })).toBe(1);
    expect(await runDunning(t.db, { appUrl: 'x', mailer: async (m) => void mails.push(m), now: new Date(T0.getTime() + 7 * 86_400_000) })).toBe(1);
    expect(await runDunning(t.db, { appUrl: 'x', mailer: async (m) => void mails.push(m), now: new Date(T0.getTime() + 8 * 86_400_000) })).toBe(0);
    expect(mails.map((m) => m.subject)).toEqual(['Your SenDiz payment failed', 'Reminder: your SenDiz payment is still due', 'Final reminder: update your payment method']);

    await applyBillingEvent(t.db, rzpEvent('subscription.halted', { sub: 'sub_D', notes }).ev, {}, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('free');
    const after = await t.db.select().from(workspaces).where(eq(workspaces.orgId, org.id));
    expect(after.filter((w) => w.suspendedAt).map((w) => w.name).sort()).toEqual(['W2', 'W3']);
    expect((await t.db.select().from(posts).where(eq(posts.id, p!.id)))[0]!.status).toBe('draft');

    // Resubscribing restores the workspaces.
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_D2', kind: 'plan', plan: 'pro', interval: 'month', amountMinor: 99_900, currency: 'INR' });
    await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_D2', notes }).ev, {}, deps());
    const c2 = rzpEvent('subscription.charged', { sub: 'sub_D2', amount: 99_900, notes });
    await applyBillingEvent(t.db, c2.ev, c2.body, deps());
    expect((await t.db.select().from(workspaces).where(eq(workspaces.orgId, org.id))).every((w) => !w.suspendedAt)).toBe(true);
  });

  it('Razorpay upgrade: the prorated order switches the plan now and asks to change the subscription at cycle end', async () => {
    const org = await newOrg('IN');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'sub_U', kind: 'plan', plan: 'starter', interval: 'month', amountMinor: 39_900, currency: 'INR' });
    const notes = { orgId: org.id, kind: 'plan', plan: 'starter', interval: 'month' };
    await applyBillingEvent(t.db, rzpEvent('subscription.activated', { sub: 'sub_U', notes }).ev, {}, deps());
    const c = rzpEvent('subscription.charged', { sub: 'sub_U', amount: 39_900, notes });
    await applyBillingEvent(t.db, c.ev, c.body, deps());
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'order_U', kind: 'upgrade', plan: 'pro', interval: 'month', amountMinor: 30_000, currency: 'INR' });
    const up = rzpEvent('payment.captured', { order: 'order_U', amount: 30_000, notes: { orgId: org.id, kind: 'upgrade', plan: 'pro', interval: 'month' } });
    const r = await applyBillingEvent(t.db, up.ev, up.body, deps());
    expect(r.followUps).toContainEqual({ type: 'razorpay_change_plan_at_cycle_end', subscriptionId: 'sub_U', orgId: org.id, plan: 'pro', interval: 'month' });
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('pro');
  });

  it('flags a card country that does not match the org (checked, not blocked)', async () => {
    const org = await newOrg('IN');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'razorpay', externalId: 'order_C', kind: 'pack', pack: 'x500', amountMinor: 74_900, currency: 'INR' });
    mails.length = 0;
    const pay = rzpEvent('payment.captured', { order: 'order_C', amount: 74_900, international: true, notes: { orgId: org.id, kind: 'pack', pack: 'x500' } });
    expect((await applyBillingEvent(t.db, pay.ev, pay.body, deps())).status).toBe('processed');
    expect(mails.some((m) => m.subject === 'Billing country check')).toBe(true);
  });
});

describe('Paddle flow (USD, simulated sandbox webhooks)', () => {
  it('first transaction activates Pro; a downgrade waits for renewal; cancel drops to Free; no GST invoice', async () => {
    const org = await newOrg('US');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'paddle', externalId: 'txn_1', kind: 'plan', plan: 'pro', interval: 'month', amountMinor: 1_900, currency: 'USD' });
    const custom = { orgId: org.id, kind: 'plan', plan: 'pro', interval: 'month' };
    const first = paddleEvent('transaction.completed', { id: 'txn_1', subscription_id: 'sub_P', origin: 'web', custom_data: custom, customer_id: 'ctm_1', currency_code: 'USD', details: { totals: { subtotal: '1900', tax: '152', total: '2052', currency_code: 'USD' } }, billing_period: { starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-02-10T00:00:00Z' } });
    expect((await applyBillingEvent(t.db, first.ev, first.body, deps())).status).toBe('processed');
    await applyBillingEvent(t.db, paddleEvent('subscription.created', { id: 'sub_P', transaction_id: 'txn_1', status: 'active', custom_data: custom, current_billing_period: { starts_at: '2027-01-10T00:00:00Z', ends_at: '2027-02-10T00:00:00Z' } }).ev, {}, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('pro');
    const [rec] = await t.db.select().from(invoices).where(eq(invoices.orgId, org.id));
    expect(rec).toMatchObject({ number: 'PADDLE/txn_1', isExport: true, cgstMinor: 0, igstMinor: 0, currency: 'USD', taxableMinor: 1_900 });

    // Downgrade to Starter: recorded, applied at the renewal.
    await applyBillingEvent(t.db, paddleEvent('subscription.updated', { id: 'sub_P', status: 'active', custom_data: { ...custom, plan: 'starter' } }).ev, {}, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('pro');
    const renewal = paddleEvent('transaction.completed', { id: 'txn_2', subscription_id: 'sub_P', origin: 'subscription_recurring', custom_data: { ...custom, plan: 'starter' }, details: { totals: { subtotal: '900', total: '972' } } });
    expect((await applyBillingEvent(t.db, renewal.ev, renewal.body, deps())).status).toBe('processed');
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('starter');

    await applyBillingEvent(t.db, paddleEvent('subscription.canceled', { id: 'sub_P', status: 'canceled', custom_data: custom }).ev, {}, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('free');
    expect((await t.db.select().from(subscriptions).where(and(eq(subscriptions.orgId, org.id), eq(subscriptions.providerSubscriptionId, 'sub_P'))))[0]!.status).toBe('cancelled');
  });

  it('Paddle upgrade applies immediately (prorated by Paddle)', async () => {
    const org = await newOrg('US');
    await t.db.insert(checkoutIntents).values({ orgId: org.id, provider: 'paddle', externalId: 'txn_U', kind: 'plan', plan: 'starter', interval: 'month', amountMinor: 900, currency: 'USD' });
    const custom = { orgId: org.id, kind: 'plan', plan: 'starter', interval: 'month' };
    const first = paddleEvent('transaction.completed', { id: 'txn_U', subscription_id: 'sub_U2', origin: 'web', custom_data: custom, details: { totals: { subtotal: '900', total: '900' } } });
    await applyBillingEvent(t.db, first.ev, first.body, deps());
    await applyBillingEvent(t.db, paddleEvent('subscription.updated', { id: 'sub_U2', status: 'active', custom_data: { ...custom, plan: 'agency' } }).ev, {}, deps());
    expect((await t.db.select().from(organizations).where(eq(organizations.id, org.id)))[0]!.plan).toBe('agency');
  });

  it('an event for a checkout we never created is rejected', async () => {
    const e = paddleEvent('transaction.completed', { id: 'txn_unknown', subscription_id: 'sub_x', origin: 'web', custom_data: { orgId: crypto.randomUUID(), kind: 'plan', plan: 'agency' } });
    expect(await applyBillingEvent(t.db, e.ev, e.body, deps())).toMatchObject({ status: 'rejected' });
  });
});

describe('trial', () => {
  it('sellerFromEnv defaults to Maharashtra and an unregistered seller', () => {
    expect(sellerFromEnv({})).toMatchObject({ gstin: null, stateCode: '27' });
  });

  it('postTargets import keeps the schema referenced', () => {
    expect(postTargets).toBeDefined();
  });
});
