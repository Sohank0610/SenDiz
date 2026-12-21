import 'server-only';
import { createHash } from 'node:crypto';
import { getDb, writeAudit } from '@sendiz/db';
import { and, desc, eq } from '@sendiz/db/orm';
import { auditLogs } from '@sendiz/db/schema';
import type { CredentialDeps } from './auth-flows';
import { escapeHtml, sendEmail } from './email';
import { LoginGuard, tooManyRequests } from './security/rate-limit';
import { clientIp, isAllowedOrigin, originAllowlist } from './security/request';
import { verifyTurnstile } from './security/turnstile';

export function sha(value: string): string {
  return createHash('sha256')
    .update(`${process.env.IP_HASH_SALT ?? ''}:${value}`)
    .digest('hex')
    .slice(0, 32);
}

function deviceHash(req: Request): string {
  return sha(`${req.headers.get('user-agent') ?? 'unknown'}|${req.headers.get('cf-ipcountry') ?? 'XX'}`);
}

export const accountGuard = () => new LoginGuard({ maxFailures: 5 });
export const ipGuard = () => new LoginGuard({ maxFailures: 20 });

export function credentialDeps(req: Request): CredentialDeps {
  const ip = clientIp(req.headers);
  return {
    guard: accountGuard(),
    verifyTurnstile: (token, remoteIp) => verifyTurnstile(token, remoteIp),
    hash: sha,
    audit: (action, meta, userId) =>
      writeAudit(getDb(), {
        action,
        actorUserId: userId ?? null,
        // Country from the edge (Cloudflare or Vercel) feeds the new-country sign-in alert.
        meta: { ...meta, deviceSeen: deviceHash(req), country: req.headers.get('cf-ipcountry') ?? req.headers.get('x-vercel-ip-country') ?? null },
        ip,
      }),
  };
}

/** CSRF defence for custom JSON POST handlers: same-origin only (CORS allowlist). */
export function rejectCrossOrigin(req: Request): Response | null {
  if (!isAllowedOrigin(req.headers.get('origin'), originAllowlist())) {
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }
  return null;
}

export function flowResponse(r: { status: number; body: unknown; retryAfter?: number }) {
  if (r.status === 429 && r.retryAfter) return tooManyRequests(r.retryAfter);
  return Response.json(r.body, { status: r.status });
}

/**
 * New-device email alert (spec B9). A device = user agent + country; if this user has logged in
 * before but never from this device, email them.
 */
/** Best effort: a failed alert email (for example Resend not set up yet) must never block sign-in. */
export async function alertIfNewDevice(req: Request, userId: string, email: string): Promise<void> {
  try {
    await newDeviceAlert(req, userId, email);
  } catch (e) {
    console.warn('new-device alert not sent:', (e as Error).message);
  }
}

async function newDeviceAlert(req: Request, userId: string, email: string): Promise<void> {
  const device = deviceHash(req);
  // Skip the login row the flow just wrote (offset 1) and compare with earlier sign-ins.
  const prior = await getDb()
    .select({ meta: auditLogs.meta })
    .from(auditLogs)
    .where(and(eq(auditLogs.actorUserId, userId), eq(auditLogs.action, 'auth.login')))
    .orderBy(desc(auditLogs.createdAt))
    .limit(50)
    .offset(1);
  if (prior.length === 0) return; // first ever sign-in
  const seen = prior.some((p) => (p.meta as { deviceSeen?: string } | null)?.deviceSeen === device);
  if (seen) return;
  const ua = req.headers.get('user-agent') ?? 'unknown';
  const country = req.headers.get('cf-ipcountry') ?? 'unknown';
  const when = new Date().toUTCString();
  await sendEmail({
    to: email,
    subject: 'New sign-in to your SenDiz account',
    text: `We noticed a sign-in to SenDiz from a new device.\n\nDevice: ${ua}\nCountry: ${country}\nTime: ${when}\n\nIf this was you, no action is needed. If not, change your password and sign out of all sessions from Settings > Security.`,
    html: `<p>We noticed a sign-in to SenDiz from a new device.</p><p><b>Device:</b> ${escapeHtml(ua)}<br/><b>Country:</b> ${escapeHtml(country)}<br/><b>Time:</b> ${when}</p><p>If this wasn't you, change your password and sign out of all sessions from Settings &rarr; Security.</p>`,
  }).catch((e) => console.error('new-device email failed', e));
}
