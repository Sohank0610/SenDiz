import 'server-only';
import { withUser } from '@sendiz/db';
import { memberships, organizations, workspaces } from '@sendiz/db/schema';
import { asc, eq } from '@sendiz/db/orm';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { db } from './db';

export const ORG_COOKIE = 'sdz_org';

export interface MyOrg {
  id: string;
  name: string;
  slug: string;
  country: string;
  currency: 'INR' | 'USD';
  plan: 'free' | 'starter' | 'pro' | 'agency';
  trialEndsAt: Date | null;
  role: 'owner' | 'admin' | 'member';
}

/** Orgs the user belongs to, read under RLS. */
export const listMyOrgs = cache(async (userId: string): Promise<MyOrg[]> => {
  return withUser(db(), userId, (tx) =>
    tx
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        country: organizations.country,
        currency: organizations.currency,
        plan: organizations.plan,
        trialEndsAt: organizations.trialEndsAt,
        role: memberships.orgRole,
      })
      .from(organizations)
      .innerJoin(memberships, eq(memberships.orgId, organizations.id))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(organizations.createdAt)),
  );
});

/** The selected org: cookie value if (and only if) the user is a member, else their first org. */
export const getCurrentOrg = cache(async (userId: string): Promise<MyOrg | null> => {
  const orgs = await listMyOrgs(userId);
  const wanted = (await cookies()).get(ORG_COOKIE)?.value;
  return orgs.find((o) => o.id === wanted) ?? orgs[0] ?? null;
});

export interface MyWorkspace {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  timezone: string;
  primaryLanguage: string;
}

/** Workspaces visible to the user in an org (RLS limits members to assigned ones). */
export const listMyWorkspaces = cache(async (userId: string, orgId: string): Promise<MyWorkspace[]> => {
  return withUser(db(), userId, (tx) =>
    tx
      .select({
        id: workspaces.id,
        orgId: workspaces.orgId,
        name: workspaces.name,
        slug: workspaces.slug,
        timezone: workspaces.timezone,
        primaryLanguage: workspaces.primaryLanguage,
      })
      .from(workspaces)
      .where(eq(workspaces.orgId, orgId))
      .orderBy(asc(workspaces.createdAt)),
  );
});

export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  return base || 'workspace';
}
