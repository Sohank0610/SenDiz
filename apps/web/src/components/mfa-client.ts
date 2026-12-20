'use client';
import { useBrowserValue } from '@/lib/browser';
import { postJson } from '@/lib/client-fetch';

type PKC = typeof PublicKeyCredential & {
  parseCreationOptionsFromJSON?: (j: unknown) => PublicKeyCredentialCreationOptions;
  parseRequestOptionsFromJSON?: (j: unknown) => PublicKeyCredentialRequestOptions;
};

export function passkeysSupported(): boolean {
  const P = (globalThis as { PublicKeyCredential?: PKC }).PublicKeyCredential;
  return Boolean(P?.parseCreationOptionsFromJSON && P?.parseRequestOptionsFromJSON);
}

/** Runs the WebAuthn ceremony in the browser; the server relays options/results to Supabase Auth. */
export async function runPasskey(
  args: { mode: 'create'; friendlyName: string } | { mode: 'request'; factorId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const P = PublicKeyCredential as PKC;
  const opts = await postJson<{ factorId: string; challengeId: string; type: 'create' | 'request'; publicKey: unknown }>(
    '/api/auth/mfa/passkey/options',
    args,
  );
  if (!opts.ok) return opts;
  const { factorId, challengeId, type, publicKey } = opts.data;
  let cred: Credential | null;
  try {
    cred =
      type === 'create'
        ? await navigator.credentials.create({ publicKey: P.parseCreationOptionsFromJSON!(publicKey) })
        : await navigator.credentials.get({ publicKey: P.parseRequestOptionsFromJSON!(publicKey) });
  } catch {
    return { ok: false, error: 'The passkey prompt was cancelled or timed out.' };
  }
  if (!cred) return { ok: false, error: 'No passkey was provided.' };
  const credential = (cred as PublicKeyCredential & { toJSON(): Record<string, unknown> }).toJSON();
  const v = await postJson('/api/auth/mfa/passkey/verify', { factorId, challengeId, type, credential });
  return v.ok ? { ok: true } : v;
}

/** Hydration-safe: false on the server and first render, real value after mount. */
export function usePasskeySupport(): boolean {
  return useBrowserValue(passkeysSupported, false);
}
