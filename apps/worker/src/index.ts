import { createServer } from 'node:http';
import { aiCachePrune, approvalReminder, captureError, pruneAuditLogs, runPrivacyPurge, runSecurityAlerts, enabledWaveBFromFlags, runLifecycleEmails, getDb, metaWhatsApp, runApprovalTimers, runDunning } from '@sendiz/db';
import { mediaAssets } from '@sendiz/db/schema';
import { and, eq, sql } from '@sendiz/db/orm';
import { PgBoss } from 'pg-boss';
import { depsFromEnv } from './env';
import { healthPort, KEEPALIVE_MS, keepAliveUrl, pingKeepAlive } from './hosting';
import { monthlyReports, pullMetrics } from './analytics';
import { createWorker } from './loop';
import { makeEnqueuers, queueStarter, startScanQueue } from './queues';
import { alertExpiring, dispatchDue, enqueuePendingScans, preflightUpcoming, refreshTokens, sweep } from './scheduler';

const log = (msg: string, meta?: Record<string, unknown>) =>
  console.info(JSON.stringify({ level: 'info', svc: 'worker', msg, ...meta, t: new Date().toISOString() }));

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const db = getDb(url);
const boss = new PgBoss({ connectionString: url, schema: 'pgboss', max: 3 });
boss.on('error', (e) => console.error(JSON.stringify({ level: 'error', svc: 'worker', msg: 'pg-boss', error: String(e) })));
await boss.start();
const deps = depsFromEnv(db, makeEnqueuers(boss));
const baseEnabled = [...deps.enabledPlatforms]; // Wave A + ENABLED_WAVE_B at start-up
const startPlatforms = queueStarter(boss, deps);
await startPlatforms(baseEnabled);
await startScanQueue(boss, deps);

/** Run `fn` every `ms`, never overlapping itself; errors are logged, not fatal. */
function every(name: string, ms: number, fn: () => Promise<unknown>) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', svc: 'worker', msg: `${name} failed`, error: ((e as Error).message.split('\n')[0] ?? '').slice(0, 200), cause: String((e as { cause?: Error }).cause?.message ?? '').slice(0, 300) }));
      await captureError(e, { service: 'worker', tags: { job: name } });
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(tick, ms);
}

const timers = [
  every('dispatch', 15_000, () => dispatchDue(deps)),
  every('scans', 10_000, () => enqueuePendingScans(deps)),
  every('sweep', 60_000, () => sweep(deps)),
  every('preflight', 60_000, () => preflightUpcoming(deps)),
  every('refresh', 5 * 60_000, () => refreshTokens(deps)),
  every('expiring', 60 * 60_000, () => alertExpiring(deps)),
  every('ai-cache-prune', 60 * 60_000, () => aiCachePrune(deps.db)),
  // Billing dunning: day-3 and day-7 reminders for past-due subscriptions (day 0 is sent by the webhook).
  every('dunning', 60 * 60_000, () => runDunning(deps.db, { appUrl: deps.appUrl, mailer: deps.mailer })),
  // Analytics: metrics every 6 h for 30 days (checked every 30 min); monthly reports on the 1st.
  every('metrics-pull', 30 * 60_000, () => pullMetrics(deps)),
  every('monthly-reports', 60 * 60_000, () => monthlyReports(deps)),
  // DPDP/GDPR: organizations and accounts whose 30-day deletion window has ended are purged.
  every('privacy-purge', 60 * 60_000, () => runPrivacyPurge(deps.db, deps.now(), { deleteObject: (k) => deps.store.delete(k) })),
  every('security-alerts', 5 * 60_000, () => runSecurityAlerts(deps.db, deps.now(), { mailer: deps.mailer, appUrl: deps.appUrl })),
  every('audit-retention', 24 * 60 * 60_000, () => pruneAuditLogs(deps.db, deps.now())),
  every('lifecycle-emails', 60 * 60_000, () => runLifecycleEmails(deps.db, deps.now(), { appUrl: deps.appUrl, mailer: deps.mailer })),
  // Approvals: auto-approve after the workspace window, one reminder at 24 h, expire old links.
  // Wave B platforms switched on by an admin flag (after app review) join ENABLED_WAVE_B.
  every('platform-flags', 60_000, async () => {
    const flagged = (await enabledWaveBFromFlags(deps.db)) as typeof deps.enabledPlatforms;
    const next = [...new Set([...baseEnabled, ...flagged])];
    await startPlatforms(next); // a queue must exist before a post can be sent to it
    deps.enabledPlatforms.splice(0, deps.enabledPlatforms.length, ...next);
  }),
  every('approval-timers', 60_000, () =>
    runApprovalTimers(deps.db, deps.now(), {
      remind: approvalReminder(deps.db, {
        appUrl: deps.appUrl,
        mailer: deps.mailer,
        wa: metaWhatsApp(),
        waCostMicros: Number(process.env.WHATSAPP_UTILITY_RATE_MICROS ?? 0) || 0,
        imageUrl: async (mediaId) => {
          const [m] = await deps.db.select({ key: mediaAssets.r2Key, mime: mediaAssets.mime }).from(mediaAssets).where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.scanStatus, 'clean')));
          return m && m.mime.startsWith('image/') ? deps.store.presignGet(m.key, 900).catch(() => null) : null;
        },
      }),
    }),
  ),
];

const heartbeat = createWorker({ log, intervalMs: Number(process.env.WORKER_TICK_MS ?? 30_000), checkDb: async () => void (await db.execute(sql`select 1`)) });
await heartbeat.start();

// Free always-on hosting (Render): ping our own public /healthz so the service never idles out.
const keepAlive = keepAliveUrl(process.env);
if (keepAlive) {
  // No ping at start-up (the public URL isn't routed yet); a failed ping is logged, not sent to Sentry.
  timers.push(
    setInterval(() => {
      pingKeepAlive(keepAlive).catch((e) =>
        console.error(JSON.stringify({ level: 'error', svc: 'worker', msg: 'keepalive failed', error: String((e as Error).message).slice(0, 200), t: new Date().toISOString() })),
      );
    }, KEEPALIVE_MS),
  );
  log('keep-alive enabled', { url: keepAlive, everyMs: KEEPALIVE_MS });
}

const port = healthPort(process.env);
const server = createServer((req, res) => {
  if (req.url === '/healthz') {
    const ok = heartbeat.healthy();
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok, ticks: heartbeat.state.ticks }));
    return;
  }
  res.writeHead(404).end();
});
server.listen(port, () => log('worker ready', { port }));

async function shutdown(signal: string) {
  log('shutting down', { signal });
  timers.forEach(clearInterval);
  server.close();
  await boss.stop({ graceful: true, timeout: 20_000 });
  await heartbeat.stop();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
