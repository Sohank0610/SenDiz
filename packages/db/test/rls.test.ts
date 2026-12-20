import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthzError, requireRole } from '../src/authz';
import { withUser } from '../src/client';
import {
  auditLogs,
  invites,
  memberships,
  organizations,
  posts,
  workspaceMembers,
  workspaces,
} from '../src/schema';
import { createTestDb, type TestDb } from '../src/testing';

/** Drizzle wraps Postgres errors ("Failed query: ..."); match against the real cause too. */
async function failsWith(p: Promise<unknown>, re: RegExp) {
  let err: unknown;
  try {
    await p;
  } catch (e) {
    err = e;
  }
  expect(err, 'expected the operation to fail').toBeDefined();
  const e = err as { message?: string; cause?: { message?: string } };
  expect(`${e.message ?? ''} | ${e.cause?.message ?? ''}`).toMatch(re);
}

let t: TestDb;
let ownerA: string, adminA: string, memberA: string, ownerB: string;
let orgA: string, orgB: string, wsA1: string, wsA2: string, wsB1: string;

async function createOrg(userId: string, name: string, country = 'IN') {
  return withUser(t.db, userId, async (tx) => {
    const r = await tx.execute<{ id: string }>(
      sql`select app.create_organization(${name}, ${name.toLowerCase().replace(/\s+/g, '-')}, ${country}) as id`,
    );
    return (r as unknown as { rows: { id: string }[] }).rows[0]!.id;
  });
}

beforeAll(async () => {
  t = await createTestDb();
  ownerA = await t.createUser('owner-a@example.test');
  adminA = await t.createUser('admin-a@example.test');
  memberA = await t.createUser('member-a@example.test');
  ownerB = await t.createUser('owner-b@example.test');

  orgA = await createOrg(ownerA, 'Agency A');
  orgB = await createOrg(ownerB, 'Agency B', 'US');

  // Server-side setup (owner connection) for the fixtures.
  await t.db.insert(memberships).values([
    { orgId: orgA, userId: adminA, orgRole: 'admin' },
    { orgId: orgA, userId: memberA, orgRole: 'member' },
  ]);
  [{ id: wsA1 }, { id: wsA2 }] = (await t.db
    .insert(workspaces)
    .values([
      { orgId: orgA, name: 'Cafe', slug: 'cafe' },
      { orgId: orgA, name: 'Skincare', slug: 'skincare' },
    ])
    .returning({ id: workspaces.id })) as [{ id: string }, { id: string }];
  [{ id: wsB1 }] = (await t.db
    .insert(workspaces)
    .values({ orgId: orgB, name: 'B brand', slug: 'b-brand' })
    .returning({ id: workspaces.id })) as [{ id: string }];
  await t.db
    .insert(workspaceMembers)
    .values({ workspaceId: wsA1, userId: memberA, role: 'editor' });
  await t.db.insert(posts).values([
    { orgId: orgA, workspaceId: wsA1, baseText: 'A1 post' },
    { orgId: orgA, workspaceId: wsA2, baseText: 'A2 post' },
    { orgId: orgB, workspaceId: wsB1, baseText: 'B secret' },
  ]);
});

afterAll(async () => {
  await t?.close();
});

describe('org creation', () => {
  it('derives currency and provider from country and makes the caller owner', async () => {
    const [a] = await t.db.select().from(organizations).where(eq(organizations.id, orgA));
    const [b] = await t.db.select().from(organizations).where(eq(organizations.id, orgB));
    expect(a).toMatchObject({ currency: 'INR', billingProvider: 'razorpay', plan: 'free' });
    expect(b).toMatchObject({ currency: 'USD', billingProvider: 'paddle' });
    const [m] = await t.db.select().from(memberships).where(eq(memberships.orgId, orgA)).limit(1);
    expect(m?.orgRole).toBe('owner');
  });
});

describe('RLS isolation: org A vs org B', () => {
  it('user in org A sees no org B rows on any table', async () => {
    await withUser(t.db, ownerA, async (tx) => {
      const orgs = await tx.select().from(organizations);
      expect(orgs.map((o) => o.id)).toEqual([orgA]);
      const ws = await tx.select().from(workspaces);
      expect(ws.map((w) => w.id).sort()).toEqual([wsA1, wsA2].sort());
      const p = await tx.select().from(posts);
      expect(p.some((x) => x.baseText === 'B secret')).toBe(false);
      expect(await tx.select().from(workspaces).where(eq(workspaces.id, wsB1))).toEqual([]);
    });
  });

  it('cannot update, delete or insert into org B', async () => {
    await withUser(t.db, ownerA, async (tx) => {
      const upd = await tx
        .update(organizations)
        .set({ name: 'pwned' })
        .where(eq(organizations.id, orgB))
        .returning();
      expect(upd).toEqual([]);
      const del = await tx.delete(workspaces).where(eq(workspaces.id, wsB1)).returning();
      expect(del).toEqual([]);
    });
    await failsWith(
      withUser(t.db, ownerA, (tx) =>
        tx.insert(posts).values({ orgId: orgB, workspaceId: wsB1, baseText: 'x' }),
      ),
      /row-level security|permission denied/,
    );
    // Spoofing: own workspace with someone else's org_id is rejected too.
    await failsWith(
      withUser(t.db, ownerA, (tx) =>
        tx.insert(posts).values({ orgId: orgB, workspaceId: wsA1, baseText: 'x' }),
      ),
      /row-level security|permission denied/,
    );
  });

  it('requireRole returns 404 for another org and its workspaces', async () => {
    await expect(requireRole(t.db, { userId: ownerA, orgId: orgB })).rejects.toMatchObject({
      status: 404,
    });
    await expect(requireRole(t.db, { userId: ownerA, workspaceId: wsB1 })).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      requireRole(t.db, { userId: ownerA, workspaceId: 'not-a-uuid' }),
    ).rejects.toBeInstanceOf(AuthzError);
  });
});

describe('workspace member scoping', () => {
  it('a member sees only assigned workspaces and their posts', async () => {
    await withUser(t.db, memberA, async (tx) => {
      const ws = await tx.select().from(workspaces);
      expect(ws.map((w) => w.id)).toEqual([wsA1]);
      const p = await tx.select().from(posts);
      expect(p.map((x) => x.baseText)).toEqual(['A1 post']);
    });
    await expect(requireRole(t.db, { userId: memberA, workspaceId: wsA2 })).rejects.toMatchObject({
      status: 404,
    });
    const access = await requireRole(t.db, { userId: memberA, workspaceId: wsA1 });
    expect(access.workspaceRole).toBe('editor');
  });

  it('removing a member from the org removes workspace access', async () => {
    const temp = await t.createUser('temp@example.test');
    await t.db.insert(memberships).values({ orgId: orgA, userId: temp, orgRole: 'member' });
    await t.db.insert(workspaceMembers).values({ workspaceId: wsA1, userId: temp, role: 'viewer' });
    await withUser(t.db, adminA, (tx) =>
      tx.delete(memberships).where(eq(memberships.userId, temp)),
    );
    const left = await t.db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, temp));
    expect(left).toEqual([]);
  });
});

describe('privilege escalation', () => {
  it('a member cannot promote themselves or touch org settings', async () => {
    await withUser(t.db, memberA, async (tx) => {
      const r = await tx
        .update(memberships)
        .set({ orgRole: 'owner' })
        .where(eq(memberships.userId, memberA))
        .returning();
      expect(r).toEqual([]);
      const o = await tx
        .update(organizations)
        .set({ name: 'mine now' })
        .where(eq(organizations.id, orgA))
        .returning();
      expect(o).toEqual([]);
    });
    await expect(
      requireRole(t.db, { userId: memberA, orgId: orgA, minOrgRole: 'admin' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      requireRole(t.db, { userId: memberA, orgId: orgA, minOrgRole: 'owner' }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('nobody can change plan or trial from the client, not even the owner', async () => {
    await failsWith(
      withUser(t.db, ownerA, (tx) =>
        tx.update(organizations).set({ plan: 'agency' }).where(eq(organizations.id, orgA)),
      ),
      /permission denied/,
    );
  });

  it('a member cannot create workspaces, invites or assign themselves to a workspace', async () => {
    await failsWith(
      withUser(t.db, memberA, (tx) =>
        tx.insert(workspaces).values({ orgId: orgA, name: 'x', slug: 'x' }),
      ),
      /row-level security/,
    );
    await failsWith(
      withUser(t.db, memberA, (tx) =>
        tx.insert(workspaceMembers).values({ workspaceId: wsA2, userId: memberA, role: 'manager' }),
      ),
      /row-level security/,
    );
    await failsWith(
      withUser(t.db, memberA, (tx) =>
        tx.insert(invites).values({
          orgId: orgA,
          email: 'x@example.test',
          orgRole: 'member',
          tokenHash: 'h1',
          invitedBy: memberA,
          expiresAt: new Date(Date.now() + 1000),
        }),
      ),
      /row-level security/,
    );
  });

  it('an admin cannot demote or remove the owner, nor invite admins', async () => {
    await failsWith(
      withUser(t.db, adminA, (tx) =>
        tx.update(memberships).set({ orgRole: 'member' }).where(eq(memberships.userId, ownerA)),
      ),
      /only an owner/,
    );
    await failsWith(
      withUser(t.db, adminA, (tx) => tx.delete(memberships).where(eq(memberships.userId, ownerA))),
      /only an owner/,
    );
    await failsWith(
      withUser(t.db, adminA, (tx) =>
        tx.update(memberships).set({ orgRole: 'owner' }).where(eq(memberships.userId, adminA)),
      ),
      /only an owner/,
    );
    await failsWith(
      withUser(t.db, adminA, (tx) =>
        tx.insert(invites).values({
          orgId: orgA,
          email: 'x@example.test',
          orgRole: 'admin',
          tokenHash: 'h2',
          invitedBy: adminA,
          expiresAt: new Date(Date.now() + 1000),
        }),
      ),
      /row-level security/,
    );
  });

  it('the last owner cannot leave', async () => {
    await failsWith(
      withUser(t.db, ownerA, (tx) => tx.delete(memberships).where(eq(memberships.userId, ownerA))),
      /at least one owner/,
    );
  });
});

describe('invites', () => {
  it('accepts a valid invite only for the invited email, once, before expiry', async () => {
    const invitee = await t.createUser('invitee@example.test');
    const other = await t.createUser('other@example.test');
    await withUser(t.db, adminA, (tx) =>
      tx.insert(invites).values({
        orgId: orgA,
        email: 'invitee@example.test',
        orgRole: 'member',
        workspaceIds: [wsA2, wsB1],
        tokenHash: 'good',
        invitedBy: adminA,
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
      }),
    );
    await t.db.insert(invites).values({
      orgId: orgA,
      email: 'invitee@example.test',
      orgRole: 'member',
      tokenHash: 'expired',
      expiresAt: new Date(Date.now() - 1000),
    });
    const accept = (uid: string, h: string) =>
      withUser(t.db, uid, (tx) => tx.execute(sql`select app.accept_invite(${h})`));

    await failsWith(accept(other, 'good'), /different email/);
    await failsWith(accept(invitee, 'expired'), /invalid or expired/);
    await accept(invitee, 'good');
    await failsWith(accept(invitee, 'good'), /invalid or expired/);

    const ws = await withUser(t.db, invitee, (tx) => tx.select().from(workspaces));
    // Cross-org workspace id smuggled into the invite is ignored.
    expect(ws.map((w) => w.id)).toEqual([wsA2]);
  });
});

describe('audit log', () => {
  it('is append-only and hidden from other orgs and plain members', async () => {
    await t.db.insert(auditLogs).values({ orgId: orgA, action: 'org.created' });
    await failsWith(t.db.update(auditLogs).set({ action: 'x' }), /append-only/);
    await failsWith(t.db.delete(auditLogs), /append-only/);
    const asB = await withUser(t.db, ownerB, (tx) => tx.select().from(auditLogs));
    expect(asB).toEqual([]);
    const asMember = await withUser(t.db, memberA, (tx) => tx.select().from(auditLogs));
    expect(asMember).toEqual([]);
    const asOwner = await withUser(t.db, ownerA, (tx) => tx.select().from(auditLogs));
    expect(asOwner.length).toBeGreaterThan(0);
  });
});

describe('RLS coverage', () => {
  it('every public table has RLS enabled', async () => {
    const r = await t.pg.query<{ tablename: string }>(
      `select c.relname as tablename from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
    );
    expect(r.rows).toEqual([]);
  });
});
