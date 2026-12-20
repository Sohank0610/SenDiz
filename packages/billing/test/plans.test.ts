import { describe, expect, it } from 'vitest';
import { PLANS, effectivePlan, workspaceLimit, yearlyMinor } from '../src/plans';

describe('plans (B7)', () => {
  it('prices in minor units and yearly = 10x monthly', () => {
    expect(PLANS.pro.monthlyMinor.INR).toBe(99_900);
    expect(yearlyMinor('pro', 'INR')).toBe(999_000);
    expect(yearlyMinor('agency', 'USD')).toBe(49_000);
  });
  it('trial grants Pro only while active and never downgrades', () => {
    const future = new Date(Date.now() + 86_400_000);
    const past = new Date(Date.now() - 1);
    expect(effectivePlan('free', future)).toBe('pro');
    expect(effectivePlan('free', past)).toBe('free');
    expect(effectivePlan('agency', future)).toBe('agency');
  });
  it('extra workspace packs add 5 each', () => {
    expect(workspaceLimit('agency', 2)).toBe(25);
  });
});
