import { describe, expect, it } from 'vitest';
import { allowDateParams } from '../src/client';

describe('postgres-js date parameters (production driver)', () => {
  it('serialises Date objects in raw sql parameters to ISO strings, leaving strings alone', () => {
    const passThrough = (v: unknown) => v; // what drizzle installs
    const client = { options: { serializers: { 1184: passThrough, 1114: passThrough, 1082: passThrough } as Record<number, (v: unknown) => unknown> } };
    allowDateParams(client);
    const d = new Date('2027-03-31T18:30:00Z');
    expect(client.options.serializers[1184]!(d)).toBe('2027-03-31T18:30:00.000Z');
    expect(client.options.serializers[1082]!(d)).toBe('2027-03-31T18:30:00.000Z');
    expect(client.options.serializers[1114]!('2027-04-01 00:00:00')).toBe('2027-04-01 00:00:00');
  });
});
