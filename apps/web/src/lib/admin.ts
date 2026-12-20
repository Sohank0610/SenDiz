import 'server-only';
import { isPlatformAdmin } from '@sendiz/db';
import { notFound } from 'next/navigation';
import { getMfaState, getSessionUser, type SessionUser } from './auth';
import { db } from './db';

/**
 * Platform admins only (platform_admins row) with a verified second factor (aal2).
 * Everyone else gets a 404, so the admin area's existence isn't revealed.
 */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(db(), user.id))) notFound();
  const mfa = await getMfaState();
  if (mfa.currentLevel !== 'aal2' && process.env.NODE_ENV === 'production') notFound();
  return user;
}
