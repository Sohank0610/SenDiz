import { describe, expect, it } from 'vitest';
import { localToUtc } from '../src/lib/post-service';

describe('scheduling across a DST change (Phase 5 exit check)', () => {
  it('the same 09:00 local time maps to the right UTC instant before and after the change', () => {
    // New York: EST (-5) until 2027-03-14 02:00, then EDT (-4).
    expect(localToUtc('2027-03-13T09:00', 'America/New_York').toISOString()).toBe('2027-03-13T14:00:00.000Z');
    expect(localToUtc('2027-03-15T09:00', 'America/New_York').toISOString()).toBe('2027-03-15T13:00:00.000Z');
    // London: BST (+1) until 2026-10-25 02:00, then GMT (+0).
    expect(localToUtc('2026-10-24T09:00', 'Europe/London').toISOString()).toBe('2026-10-24T08:00:00.000Z');
    expect(localToUtc('2026-10-26T09:00', 'Europe/London').toISOString()).toBe('2026-10-26T09:00:00.000Z');
    // India: no DST, always +05:30.
    expect(localToUtc('2027-03-14T09:00', 'Asia/Kolkata').toISOString()).toBe('2027-03-14T03:30:00.000Z');
  });

  it('a time inside the spring-forward gap still lands on a real instant', () => {
    // 02:30 does not exist in New York on 2027-03-14; it must resolve to a valid time, not throw.
    const at = localToUtc('2027-03-14T02:30', 'America/New_York');
    expect(Number.isNaN(at.getTime())).toBe(false);
    expect(['2027-03-14T06:30:00.000Z', '2027-03-14T07:30:00.000Z']).toContain(at.toISOString());
  });
});
