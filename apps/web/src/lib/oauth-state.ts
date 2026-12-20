import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret } from '@sendiz/db';
import { cookies } from 'next/headers';

const COOKIE = 'sdz_oauth';
const TTL_SEC = 600;

export interface OAuthState {
  state: string;
  platform: string;
  workspaceId: string;
  userId: string;
  verifier?: string;
  instance?: string;
  returnTo: string;
  exp: number;
}

export function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** The state + PKCE verifier live in an AES-GCM encrypted, HttpOnly, 10-minute cookie. */
export async function saveOAuthState(s: Omit<OAuthState, 'state' | 'exp'>): Promise<string> {
  const state = randomBytes(24).toString('base64url');
  const full: OAuthState = { ...s, state, exp: Date.now() + TTL_SEC * 1000 };
  (await cookies()).set(COOKIE, encryptSecret(JSON.stringify(full)), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax', // must survive the top-level redirect back from the provider
    path: '/api/channels/callback',
    maxAge: TTL_SEC,
  });
  return state;
}

/** One-time read: the cookie is deleted whether or not it matches. */
export async function takeOAuthState(state: string | null, platform: string): Promise<OAuthState | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  jar.delete({ name: COOKIE, path: '/api/channels/callback' });
  if (!raw || !state) return null;
  try {
    const s = JSON.parse(decryptSecret(raw)) as OAuthState;
    if (s.state !== state || s.platform !== platform || s.exp < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}
