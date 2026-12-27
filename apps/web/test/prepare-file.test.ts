import { expect, it, vi } from 'vitest';
vi.mock('../src/server/media', () => ({}));

import { fitWithin, prepareFile } from '../src/lib/prepare-file';
import { uploadAll } from '../src/lib/upload-client';

it('fits photos inside the limit without enlarging small ones', () => {
  expect(fitWithin(4000, 3000)).toEqual({ w: 2048, h: 1536 });
  expect(fitWithin(3000, 4000)).toEqual({ w: 1536, h: 2048 });
  expect(fitWithin(800, 600)).toEqual({ w: 800, h: 600 });
});

it('returns the original file when it cannot be prepared', async () => {
  const f = new File(['not a photo'], 'x.jpg', { type: 'image/jpeg' });
  expect(await prepareFile(f)).toBe(f);
});

it('uploads at most three at a time and all of them', async () => {
  let now = 0;
  let most = 0;
  const done: number[] = [];
  await uploadAll([1, 2, 3, 4, 5, 6, 7], async (n) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 5));
    now--;
    done.push(n);
  });
  expect(most).toBe(3);
  expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
});
