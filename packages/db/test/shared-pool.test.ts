import { expect, it } from 'vitest';
import { sharedPoolUrl } from '../src/client';

it('moves Supabase session-pooler URLs to the shared (transaction) port and leaves others alone', () => {
  expect(sharedPoolUrl('postgresql://u.ref:p%40ss@aws-1-ap-south-1.pooler.supabase.com:5432/postgres')).toBe('postgresql://u.ref:p%40ss@aws-1-ap-south-1.pooler.supabase.com:6543/postgres');
  for (const same of ['postgresql://u:p@aws-1-ap-south-1.pooler.supabase.com:6543/postgres', 'postgresql://u:p@localhost:5432/dev', 'not a url']) expect(sharedPoolUrl(same)).toBe(same);
});
