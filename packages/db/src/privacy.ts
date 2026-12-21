/**
 * Privacy duties (DPDP Act 2023 / Rules 2025, GDPR; spec B9 Compliance):
 * consent log, data export, 30-day deletion with purge, Meta data-deletion callback.
 * Server and worker only.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { DB } from './client';
import { writeAudit, hashIp } from './audit';
import { DomainError } from './errors';
import { mainSubscription } from './billing';
import { deleteSecret } from './secrets';
import {
  approvalRequests,
  auditLogs,
  channels,
  comments,
  consentEvents,
  creditNotes,
  invoices,
  mediaAssets,
  memberships,
  metaDeletionRequests,
  notificationPreferences,
  organizations,
  postTargets,
  postVersions,
  posts,
  profiles,
  reports,
  reviewers,
  subscriptions,
  usageEvents,
  userContacts,
  workspaceMembers,
  workspaces,
} from './schema';

export const DELETION_GRACE_DAYS = 30;
const DAY = 86_400_000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

// ------------------------------------------------------------------ consent log

/** Purposes we ask consent for. Versions change when the wording changes. */
export const CONSENT_PURPOSES = {
  terms: 'Terms of service',
  privacy: 'Privacy policy',
  product_emails: 'Product and onboarding emails',
  whatsapp_approvals: 'WhatsApp approval messages (reviewer)',
} as const;
export type ConsentPurpose = keyof typeof CONSENT_PURPOSES;
export const LEGAL_VERSION = '2026-12-21';

export async function recordConsent(
  db: DB,
  e: { subjectType: 'user' | 'reviewer'; subjectId: string; orgId?: string | null; purpose: ConsentPurpose; granted: boolean; source: string; version?: string; ip?: string | null },
): Promise<void> {
  await db.insert(consentEvents).values({
    subjectType: e.subjectType,
    subjectId: e.subjectId,
    subjectHash: sha256(`${e.subjectType}:${e.subjectId}`),
    orgId: e.orgId ?? null,
    purpose: e.purpose,
    version: e.version ?? LEGAL_VERSION,
    granted: e.granted,
    source: e.source,
    ipHash: hashIp(e.ip),
  });
}

/** Latest decision per purpose for one subject. */
export async function currentConsents(db: DB, subjectType: 'user' | 'reviewer', subjectId: string) {
  const rows = await db
    .select()
    .from(consentEvents)
    .where(and(eq(consentEvents.subjectType, subjectType), eq(consentEvents.subjectId, subjectId)))
    .orderBy(desc(consentEvents.createdAt));
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!latest.has(r.purpose)) latest.set(r.purpose, r);
  return { latest, history: rows };
}

// ------------------------------------------------------------------ export

const stripSecrets = <T extends Record<string, unknown>>(row: T, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));

/** Everything the organization stored, as JSON. Tokens, password and token hashes are never included. */
export async function exportOrgData(db: DB, orgId: string) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw new DomainError('Organization not found.');
  const byOrg = <T>(q: Promise<T[]>) => q;
  const [ws, members, chans, postRows, versions, targets, media, reviewerRows, approvals, commentRows, reportRows, subs, invoiceRows, notes, usage] = await Promise.all([
    byOrg(db.select().from(workspaces).where(eq(workspaces.orgId, orgId))),
    byOrg(db.select({ userId: memberships.userId, role: memberships.orgRole, email: profiles.email, name: profiles.fullName }).from(memberships).leftJoin(profiles, eq(profiles.userId, memberships.userId)).where(eq(memberships.orgId, orgId))),
    byOrg(db.select().from(channels).where(eq(channels.orgId, orgId))),
    byOrg(db.select().from(posts).where(eq(posts.orgId, orgId))),
    byOrg(db.select({ v: postVersions }).from(postVersions).innerJoin(posts, eq(posts.id, postVersions.postId)).where(eq(posts.orgId, orgId))),
    byOrg(db.select({ t: postTargets }).from(postTargets).innerJoin(posts, eq(posts.id, postTargets.postId)).where(eq(posts.orgId, orgId))),
    byOrg(db.select().from(mediaAssets).where(eq(mediaAssets.orgId, orgId))),
    byOrg(db.select().from(reviewers).where(eq(reviewers.orgId, orgId))),
    byOrg(db.select().from(approvalRequests).where(eq(approvalRequests.orgId, orgId))),
    byOrg(db.select({ c: comments }).from(comments).innerJoin(posts, eq(posts.id, comments.postId)).where(eq(posts.orgId, orgId))),
    byOrg(db.select().from(reports).where(eq(reports.orgId, orgId))),
    byOrg(db.select().from(subscriptions).where(eq(subscriptions.orgId, orgId))),
    byOrg(db.select().from(invoices).where(eq(invoices.orgId, orgId))),
    byOrg(db.select().from(creditNotes).where(eq(creditNotes.orgId, orgId))),
    byOrg(db.select().from(usageEvents).where(eq(usageEvents.orgId, orgId))),
  ]);
  return {
    format: 'sendiz-export/1',
    exportedAt: new Date().toISOString(),
    organization: org,
    workspaces: ws,
    members,
    channels: chans.map((c) => stripSecrets(c, ['tokenSecretId'])),
    posts: postRows,
    postVersions: versions.map((r) => r.v),
    postTargets: targets.map((r) => r.t),
    media: media.map((m) => stripSecrets(m, ['r2Key'])),
    reviewers: reviewerRows,
    approvalRequests: approvals.map((a) => stripSecrets(a, ['tokenHash', 'tokenEnc', 'passwordHash'])),
    comments: commentRows.map((r) => r.c),
    reports: reportRows.map((r) => stripSecrets(r, ['pdfPath'])),
    subscriptions: subs,
    invoices: invoiceRows.map((r) => stripSecrets(r, ['pdfPath'])),
    creditNotes: notes.map((r) => stripSecrets(r, ['pdfPath'])),
    usage,
  };
}

/** The signed-in person's own data (DPDP right of access). */
export async function exportUserData(db: DB, userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.userId, userId));
  if (!profile) throw new DomainError('Account not found.');
  const [orgs, wsMembers, prefs, contacts, consent, activity] = await Promise.all([
    db.select({ orgId: memberships.orgId, role: memberships.orgRole, name: organizations.name }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId)).where(eq(memberships.userId, userId)),
    db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, userId)),
    db.select().from(notificationPreferences).where(eq(notificationPreferences.userId, userId)),
    db.select().from(userContacts).where(eq(userContacts.userId, userId)),
    db.select().from(consentEvents).where(and(eq(consentEvents.subjectType, 'user'), eq(consentEvents.subjectId, userId))),
    db.select({ action: auditLogs.action, orgId: auditLogs.orgId, targetType: auditLogs.targetType, targetId: auditLogs.targetId, createdAt: auditLogs.createdAt }).from(auditLogs).where(eq(auditLogs.actorUserId, userId)).orderBy(desc(auditLogs.createdAt)).limit(5000),
  ]);
  return {
    format: 'sendiz-user-export/1',
    exportedAt: new Date().toISOString(),
    profile,
    organizations: orgs,
    workspaceMemberships: wsMembers,
    notificationPreferences: prefs,
    contacts: contacts.map((c) => stripSecrets(c, ['telegramLinkTokenHash'])),
    consent,
    activity,
  };
}

// ------------------------------------------------------------------ deletion requests

/** Owner asks to delete the organization. Publishing stops now; everything is purged after 30 days. */
export async function requestOrgDeletion(db: DB, p: { orgId: string; userId: string; now?: Date; ip?: string | null }) {
  const now = p.now ?? new Date();
  const sub = await mainSubscription(db, p.orgId);
  if (sub && !sub.cancelAtPeriodEnd) throw new DomainError('Cancel the paid plan on the Billing page first, then delete the organization.');
  const dueAt = new Date(now.getTime() + DELETION_GRACE_DAYS * DAY);
  const [row] = await db
    .update(organizations)
    .set({ deletionRequestedAt: now, deletionDueAt: dueAt, deletionRequestedBy: p.userId })
    .where(and(eq(organizations.id, p.orgId), isNull(organizations.deletionRequestedAt)))
    .returning({ id: organizations.id });
  if (!row) throw new DomainError('Deletion has already been requested for this organization.');
  // Outstanding approval links stop working at once.
  await db.update(approvalRequests).set({ status: 'expired', expiresAt: now }).where(and(eq(approvalRequests.orgId, p.orgId), eq(approvalRequests.status, 'pending')));
  await writeAudit(db, { action: 'privacy.org_deletion_requested', orgId: p.orgId, actorUserId: p.userId, meta: { dueAt: dueAt.toISOString() }, ip: p.ip });
  return { dueAt };
}

export async function cancelOrgDeletion(db: DB, p: { orgId: string; userId: string; ip?: string | null }) {
  const [row] = await db
    .update(organizations)
    .set({ deletionRequestedAt: null, deletionDueAt: null, deletionRequestedBy: null })
    .where(and(eq(organizations.id, p.orgId), isNotNull(organizations.deletionRequestedAt)))
    .returning({ id: organizations.id });
  if (!row) throw new DomainError('No deletion is pending for this organization.');
  await writeAudit(db, { action: 'privacy.org_deletion_cancelled', orgId: p.orgId, actorUserId: p.userId, ip: p.ip });
}

/** True once deletion was requested: the worker refuses to publish for such orgs. */
export async function orgDeletionPending(db: DB, orgId: string): Promise<boolean> {
  const [o] = await db.select({ at: organizations.deletionRequestedAt }).from(organizations).where(eq(organizations.id, orgId));
  return !!o?.at;
}

/**
 * Orgs that block a person from deleting their account: ones they own together with other
 * members (ownership must be handed over first). Orgs where they are the only member are deleted
 * with the account.
 */
export async function accountDeletionImpact(db: DB, userId: string) {
  const owned = await db
    .select({ orgId: memberships.orgId, name: organizations.name })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(eq(memberships.userId, userId), eq(memberships.orgRole, 'owner')));
  const blocking: { orgId: string; name: string }[] = [];
  const deletedWithAccount: { orgId: string; name: string }[] = [];
  for (const o of owned) {
    const [{ others, owners }] = (await db
      .select({
        others: sql<number>`count(*) filter (where ${memberships.userId} <> ${userId})`.mapWith(Number),
        owners: sql<number>`count(*) filter (where ${memberships.userId} <> ${userId} and ${memberships.orgRole} = 'owner')`.mapWith(Number),
      })
      .from(memberships)
      .where(eq(memberships.orgId, o.orgId))) as [{ others: number; owners: number }];
    if (others === 0) deletedWithAccount.push(o);
    else if (owners === 0) blocking.push(o);
  }
  return { blocking, deletedWithAccount };
}

export async function requestAccountDeletion(db: DB, p: { userId: string; now?: Date; ip?: string | null }) {
  const now = p.now ?? new Date();
  const impact = await accountDeletionImpact(db, p.userId);
  if (impact.blocking.length) {
    throw new DomainError(`Make someone else an owner of ${impact.blocking.map((o) => o.name).join(', ')} first, or delete that organization.`);
  }
  for (const o of impact.deletedWithAccount) {
    const sub = await mainSubscription(db, o.orgId);
    if (sub && !sub.cancelAtPeriodEnd) throw new DomainError(`Cancel the paid plan of ${o.name} on the Billing page first.`);
  }
  const dueAt = new Date(now.getTime() + DELETION_GRACE_DAYS * DAY);
  const [row] = await db
    .update(profiles)
    .set({ deletionRequestedAt: now, deletionDueAt: dueAt })
    .where(and(eq(profiles.userId, p.userId), isNull(profiles.deletionRequestedAt)))
    .returning({ id: profiles.userId });
  if (!row) throw new DomainError('Account deletion has already been requested.');
  await writeAudit(db, { action: 'privacy.account_deletion_requested', actorUserId: p.userId, meta: { dueAt: dueAt.toISOString(), orgs: impact.deletedWithAccount.map((o) => o.orgId) }, ip: p.ip });
  return { dueAt, deletedWithAccount: impact.deletedWithAccount };
}

export async function cancelAccountDeletion(db: DB, p: { userId: string; ip?: string | null }) {
  const [row] = await db
    .update(profiles)
    .set({ deletionRequestedAt: null, deletionDueAt: null })
    .where(and(eq(profiles.userId, p.userId), isNotNull(profiles.deletionRequestedAt)))
    .returning({ id: profiles.userId });
  if (!row) throw new DomainError('No account deletion is pending.');
  await writeAudit(db, { action: 'privacy.account_deletion_cancelled', actorUserId: p.userId, ip: p.ip });
}

// ------------------------------------------------------------------ purge

export interface PurgeDeps {
  /** Deletes an object from R2. Missing objects must not throw. */
  deleteObject(key: string): Promise<void>;
}

/**
 * Permanently removes an organization: social tokens (vault), media and report files (R2), and
 * every row (cascade, including the 24-hour AI cache). Invoices and credit notes stay, detached,
 * because tax law requires them; their PDFs stay too.
 */
export async function purgeOrg(db: DB, orgId: string, deps: PurgeDeps, reason: string): Promise<{ files: number; secrets: number }> {
  const secrets = await db.select({ id: channels.tokenSecretId }).from(channels).where(and(eq(channels.orgId, orgId), isNotNull(channels.tokenSecretId)));
  const media = await db.select({ key: mediaAssets.r2Key }).from(mediaAssets).where(eq(mediaAssets.orgId, orgId));
  const reportFiles = await db.select({ key: reports.pdfPath }).from(reports).where(and(eq(reports.orgId, orgId), isNotNull(reports.pdfPath)));
  const keys = [...media.map((m) => m.key), ...reportFiles.map((r) => r.key!)];
  // Files first: if R2 fails we retry next run with the rows (and so the keys) still in place.
  for (const k of keys) await deps.deleteObject(k);
  await db.transaction(async (tx) => {
    for (const s of secrets) await deleteSecret(tx, s.id!);
    await tx.delete(organizations).where(eq(organizations.id, orgId));
  });
  await writeAudit(db, { action: 'privacy.org_purged', orgId, meta: { reason, files: keys.length, secrets: secrets.length } });
  return { files: keys.length, secrets: secrets.length };
}

/** Removes a person: their single-member orgs, memberships, contacts and the auth user. */
export async function purgeUser(db: DB, userId: string, deps: PurgeDeps): Promise<void> {
  const impact = await accountDeletionImpact(db, userId);
  if (impact.blocking.length) {
    // Ownership changed hands back to them since the request: keep the account and say why.
    await writeAudit(db, { action: 'privacy.account_purge_blocked', actorUserId: userId, meta: { orgs: impact.blocking.map((o) => o.orgId) } });
    return;
  }
  for (const o of impact.deletedWithAccount) await purgeOrg(db, o.orgId, deps, 'account_deleted');
  await db.transaction(async (tx) => {
    await tx.update(consentEvents).set({ subjectId: null }).where(and(eq(consentEvents.subjectType, 'user'), eq(consentEvents.subjectId, userId)));
    await tx.delete(notificationPreferences).where(eq(notificationPreferences.userId, userId));
    await tx.delete(userContacts).where(eq(userContacts.userId, userId));
    // auth.users cascades to profiles, memberships and workspace memberships.
    await tx.execute(sql`delete from auth.users where id = ${userId}::uuid`);
  });
  await writeAudit(db, { action: 'privacy.account_purged', meta: { userHash: sha256(`user:${userId}`) } });
}

/** Worker job: purge everything whose 30 days are up. */
export async function runPrivacyPurge(db: DB, now: Date, deps: PurgeDeps): Promise<{ orgs: number; users: number }> {
  const dueOrgs = await db.select({ id: organizations.id }).from(organizations).where(lte(organizations.deletionDueAt, now));
  for (const o of dueOrgs) await purgeOrg(db, o.id, deps, 'requested');
  const dueUsers = await db.select({ id: profiles.userId }).from(profiles).where(lte(profiles.deletionDueAt, now));
  for (const u of dueUsers) await purgeUser(db, u.id, deps);
  return { orgs: dueOrgs.length, users: dueUsers.length };
}

// ------------------------------------------------------------------ Meta data deletion

const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Verifies Meta's `signed_request` (HMAC-SHA256 with the app secret) and returns the app-scoped user id. */
export function parseMetaSignedRequest(signed: string, appSecret: string): { userId: string } | null {
  const [sig, payload] = signed.split('.', 2);
  if (!sig || !payload || !appSecret) return null;
  const expected = createHmac('sha256', appSecret).update(payload).digest();
  const given = b64url(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(b64url(payload).toString('utf8')) as { algorithm?: string; user_id?: string };
    if (data.algorithm?.toUpperCase() !== 'HMAC-SHA256' || typeof data.user_id !== 'string' || !/^\d{1,32}$/.test(data.user_id)) return null;
    return { userId: data.user_id };
  } catch {
    return null;
  }
}

/**
 * A person removed our Meta (or Threads) app: delete every channel they connected, with tokens.
 * Facebook/Instagram channels carry the connecting person's app-scoped id in meta.metaUserId;
 * Threads channels are keyed by the Threads user id itself.
 */
export async function handleMetaDeletion(db: DB, p: { app: 'meta' | 'threads'; metaUserId: string; now?: Date }) {
  const now = p.now ?? new Date();
  const match =
    p.app === 'threads'
      ? and(eq(channels.platform, 'threads'), eq(channels.externalId, p.metaUserId))
      : and(inArray(channels.platform, ['facebook', 'instagram']), sql`${channels.meta}->>'metaUserId' = ${p.metaUserId}`);
  const code = randomBytes(12).toString('base64url');
  const removed = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: channels.id, orgId: channels.orgId, secret: channels.tokenSecretId }).from(channels).where(match);
    for (const r of rows) if (r.secret) await deleteSecret(tx, r.secret);
    if (rows.length) await tx.delete(channels).where(inArray(channels.id, rows.map((r) => r.id)));
    await tx.insert(metaDeletionRequests).values({ confirmationCode: code, app: p.app, metaUserHash: sha256(`${p.app}:${p.metaUserId}`), status: 'completed', channelsRemoved: rows.length, completedAt: now, createdAt: now });
    return rows;
  });
  for (const orgId of new Set(removed.map((r) => r.orgId))) {
    await writeAudit(db, { action: 'privacy.meta_data_deleted', orgId, meta: { app: p.app, code, channels: removed.filter((r) => r.orgId === orgId).length } });
  }
  return { confirmationCode: code, channelsRemoved: removed.length };
}

export async function metaDeletionStatus(db: DB, code: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(code)) return null;
  const [r] = await db
    .select({ status: metaDeletionRequests.status, createdAt: metaDeletionRequests.createdAt, completedAt: metaDeletionRequests.completedAt, channelsRemoved: metaDeletionRequests.channelsRemoved })
    .from(metaDeletionRequests)
    .where(eq(metaDeletionRequests.confirmationCode, code));
  return r ?? null;
}

/** Pending deletion details for the settings pages. */
export async function deletionState(db: DB, p: { orgId?: string; userId?: string }) {
  const org = p.orgId ? (await db.select({ requestedAt: organizations.deletionRequestedAt, dueAt: organizations.deletionDueAt }).from(organizations).where(eq(organizations.id, p.orgId)))[0] : undefined;
  const user = p.userId ? (await db.select({ requestedAt: profiles.deletionRequestedAt, dueAt: profiles.deletionDueAt }).from(profiles).where(eq(profiles.userId, p.userId)))[0] : undefined;
  return { org: org?.requestedAt ? org : null, user: user?.requestedAt ? user : null };
}
