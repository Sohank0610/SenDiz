import 'server-only';
import { readPortalSession, validatePortalSession } from '@sendiz/db';
import { cookies } from 'next/headers';
import { db } from './db';

export const PORTAL_COOKIE = 'sdz_portal';

export function portalSecret(): string {
  const s = process.env.PORTAL_SESSION_SECRET ?? process.env.TOKEN_ENCRYPTION_KEY;
  if (!s) throw new Error('PORTAL_SESSION_SECRET is not set');
  return s;
}

/** The portal session for this slug, re-validated against the database on every request. */
export async function portalContext(slug: string) {
  const s = readPortalSession((await cookies()).get(PORTAL_COOKIE)?.value, portalSecret());
  if (!s) return null;
  const v = await validatePortalSession(db(), s);
  if (!v || v.workspace.slug !== slug) return null;
  return v;
}
