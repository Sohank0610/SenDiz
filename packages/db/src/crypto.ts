import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM envelope for every third-party token and secret (spec B5/B9).
 * Format: `v1:<iv b64url>:<tag b64url>:<ciphertext b64url>`. The version prefix allows key
 * rotation: add TOKEN_ENCRYPTION_KEY_V2 and bump CURRENT without breaking old values.
 */
const CURRENT = 'v1';

function keyFor(version: string, env = process.env): Buffer {
  const raw = version === 'v1' ? env.TOKEN_ENCRYPTION_KEY : env[`TOKEN_ENCRYPTION_KEY_${version.toUpperCase()}`];
  if (!raw) throw new Error(`TOKEN_ENCRYPTION_KEY for ${version} is not set`);
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return key;
}

export function encryptSecret(plaintext: string, env = process.env): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(CURRENT, env), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [CURRENT, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}

export function decryptSecret(envelope: string, env = process.env): string {
  const [version, iv, tag, ct] = envelope.split(':');
  if (!version || !iv || !tag || ct === undefined) throw new Error('Malformed secret envelope');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(version, env), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
