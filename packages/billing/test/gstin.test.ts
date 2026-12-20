import { describe, expect, it } from 'vitest';
import { gstinChecksumChar, validateGstin } from '../src/gstin';

// Build a structurally valid GSTIN with a computed checksum (no real taxpayer data).
const body = '27AAPFU0939F1Z';
const valid = body + gstinChecksumChar(body);

describe('GSTIN', () => {
  it('accepts a valid GSTIN and returns its state', () => {
    expect(validateGstin(valid, '27')).toEqual({ ok: true, stateCode: '27' });
  });
  it('rejects a bad checksum, bad format, wrong length and state mismatch', () => {
    const wrong = body + (valid.endsWith('A') ? 'B' : 'A');
    expect(validateGstin(wrong).ok).toBe(false);
    expect(validateGstin('27AAPFU0939F1A5').ok).toBe(false);
    expect(validateGstin('27AAPFU').ok).toBe(false);
    expect(validateGstin(valid, '29')).toMatchObject({ ok: false });
  });
});
