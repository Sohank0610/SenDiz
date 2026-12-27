import { R2Store } from '@sendiz/adapters';
import { expect, it } from 'vitest';
import { buildCsp } from '../src/lib/security/headers';

const accountId = 'a'.repeat(32);

it('the browser may upload to the storage address we sign', async () => {
  const store = new R2Store('media', accountId, 'id', 'secret');
  const put = new URL((await store.presignPut('w/1/x', 'image/png', 10)).url);
  const csp = buildCsp({ nonce: 'n', r2AccountId: accountId });
  const connect = csp.split('; ').find((d) => d.startsWith('connect-src '))!;
  expect(connect.split(' ')).toContain(put.origin);
  // A checksum computed before the file is known would describe an empty file.
  expect(put.searchParams.has('x-amz-checksum-crc32')).toBe(false);
});
