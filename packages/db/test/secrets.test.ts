import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../src/crypto';
import { deleteSecret, getSecret, putSecret, updateSecret } from '../src/secrets';
import { createTestDb, type TestDb } from '../src/testing';

let t: TestDb;
beforeAll(async () => {
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  t = await createTestDb();
});
afterAll(() => t.close());

describe('token encryption + Vault store', () => {
  it('round-trips and detects tampering (AES-256-GCM)', () => {
    const env = encryptSecret('hello');
    expect(decryptSecret(env)).toBe('hello');
    const parts = env.split(':');
    parts[3] = Buffer.from('evil').toString('base64url');
    expect(() => decryptSecret(parts.join(':'))).toThrow();
  });

  it('stores only ciphertext in Vault and supports update/delete', async () => {
    const id = await putSecret(t.db, { accessToken: 'tok-123' });
    const raw = await t.pg.query<{ secret: string }>('select secret from vault.secrets where id = $1', [id]);
    expect(raw.rows[0]!.secret).not.toContain('tok-123');
    expect(await getSecret(t.db, id)).toEqual({ accessToken: 'tok-123' });
    await updateSecret(t.db, id, { accessToken: 'tok-456' });
    expect(await getSecret(t.db, id)).toEqual({ accessToken: 'tok-456' });
    await deleteSecret(t.db, id);
    expect(await getSecret(t.db, id)).toBeNull();
  });

  it('is not readable by signed-in users', async () => {
    await expect(
      t.pg.exec(`set role authenticated; select * from vault.decrypted_secrets;`),
    ).rejects.toThrow(/permission denied/);
    await t.pg.exec('reset role');
  });
});
