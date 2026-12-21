import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeAudit } from '../src/audit';
import { buildEnvelope, captureError, parseDsn } from '../src/monitoring';
import { detectSecurityAlerts, runSecurityAlerts, THRESHOLDS } from '../src/security-alerts';
import { auditLogs, platformAdmins, securityAlerts } from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';
import { wantedMonitors } from '../scripts/betterstack-monitors';

let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(async () => t?.close());

describe('security alerts (spec B9)', () => {
  it('raises brute force, scanning, webhook and RLS alerts once per window and emails admins', async () => {
    const admin = await t.createUser('sec-admin@example.test');
    await t.db.insert(platformAdmins).values({ userId: admin });
    for (let i = 0; i < THRESHOLDS.loginFailures15m; i++) await writeAudit(t.db, { action: 'auth.login_failed', ip: '203.0.113.9' });
    for (let i = 0; i < THRESHOLDS.denialsPerIp10m; i++) await writeAudit(t.db, { action: 'authz.denied', ip: '198.51.100.7' });
    for (let i = 0; i < THRESHOLDS.webhookFailures15m; i++) await writeAudit(t.db, { action: 'webhook.signature_failed', meta: { provider: 'razorpay' } });
    await writeAudit(t.db, { action: 'security.rls_denied' });

    const now = new Date();
    const kinds = (await detectSecurityAlerts(t.db, now)).map((f) => f.kind).sort();
    expect(kinds).toEqual(['brute_force', 'rls_errors', 'scanning', 'webhook_signature_failures']);

    const mails: string[] = [];
    const sent = await runSecurityAlerts(t.db, now, { appUrl: 'https://app.test', mailer: async (m) => void mails.push(`${m.to}:${m.subject}`) });
    expect(sent).toBe(4);
    expect(mails.every((m) => m.startsWith('sec-admin@example.test:'))).toBe(true);
    // Same window again: nothing new is stored or sent.
    expect(await runSecurityAlerts(t.db, now, { appUrl: 'https://app.test', mailer: async () => void mails.push('again') })).toBe(0);
    expect(await t.db.select().from(securityAlerts)).toHaveLength(4);
  });

  it('flags a sign-in from a country the person has not used before', async () => {
    const u = randomUUID();
    const old = new Date(Date.now() - 5 * 86_400_000);
    await t.db.insert(auditLogs).values({ action: 'auth.login', actorUserId: u, meta: { country: 'IN' }, createdAt: old });
    await writeAudit(t.db, { action: 'auth.login', actorUserId: u, meta: { country: 'RU' } });
    const f = (await detectSecurityAlerts(t.db, new Date())).filter((x) => x.kind === 'new_country_login');
    expect(f.map((x) => x.details?.country)).toContain('RU');
  });
});

describe('Sentry envelope client', () => {
  it('parses the DSN, builds an envelope without secrets, and is a no-op without a DSN', async () => {
    const dsn = parseDsn('https://abc123@o1.ingest.sentry.io/4507')!;
    expect(dsn).toEqual({ url: 'https://o1.ingest.sentry.io/api/4507/envelope/', publicKey: 'abc123' });
    expect(parseDsn('http://abc@host/1')).toBeNull();
    const e = buildEnvelope({ error: new Error('boom token=sk_live_123') }, { service: 'worker' }, dsn, {});
    expect(e.body).toContain('boom token=[redacted]');
    expect(e.body).not.toContain('sk_live_123');
    expect(e.headers['X-Sentry-Auth']).toContain('sentry_key=abc123');
    let called = 0;
    const f = (async () => { called++; return new Response('{}'); }) as unknown as typeof fetch;
    expect(await captureError(new Error('x'), { service: 'web' }, f, {})).toBeNull();
    expect(called).toBe(0);
    expect(await captureError(new Error('x'), { service: 'web' }, f, { SENTRY_DSN: 'https://abc123@o1.ingest.sentry.io/4507' })).not.toBeNull();
    expect(called).toBe(1);
  });

  it('plans Better Stack monitors for the web health route and the worker', () => {
    expect(wantedMonitors({ APP_URL: 'https://sendiz.vercel.app/', WORKER_HEALTH_URL: 'https://w.example/healthz' }).map((m) => m.url)).toEqual(['https://sendiz.vercel.app/api/health', 'https://w.example/healthz']);
  });
});
