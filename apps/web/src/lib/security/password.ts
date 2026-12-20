export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

async function sha1Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/**
 * Have I Been Pwned range check (k-anonymity: only the first 5 hash chars leave the server).
 * Returns the breach count, or null if the service could not be reached.
 */
export async function pwnedCount(password: string, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  const hash = await sha1Hex(password);
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'SenDiz-password-check' },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    for (const line of (await res.text()).split('\n')) {
      const [s, count] = line.trim().split(':');
      if (s === suffix) return Number(count);
    }
    return 0;
  } catch {
    return null;
  }
}

export type PasswordCheck = { ok: true } | { ok: false; error: string };

export async function checkPassword(password: string, fetchImpl?: typeof fetch): Promise<PasswordCheck> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at least ${MIN_PASSWORD_LENGTH} characters.` };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: `Use at most ${MAX_PASSWORD_LENGTH} characters.` };
  }
  const count = await pwnedCount(password, fetchImpl);
  if (count && count > 0) {
    return {
      ok: false,
      error: 'This password has appeared in a data breach. Please choose a different one.',
    };
  }
  return { ok: true };
}
