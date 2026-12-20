import { createHash } from 'node:crypto';

export const INVITE_TTL_DAYS = 7;

/** Invite/approval tokens are >= 128-bit random and stored only as SHA-256 hashes. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
