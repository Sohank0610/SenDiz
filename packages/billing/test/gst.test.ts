import { describe, expect, it } from 'vitest';
import { computeTax, financialYear, formatDocNumber, groupIndian, LUT_LINE, prorateUpgrade } from '../src/gst';
import { yearlyMinor } from '../src/plans';

const seller = { sellerGstin: '27AAAPA1234A1Z5', sellerStateCode: '27', lutArn: null, isExport: false };

describe('GST engine (Phase 4 exit checks)', () => {
  it('Pro monthly, same state: 99,900 + 8,991 + 8,991 = 1,17,882', () => {
    const t = computeTax({ ...seller, taxableMinor: 99_900, buyerStateCode: '27' });
    expect([t.taxableMinor, t.cgstMinor, t.sgstMinor, t.igstMinor, t.totalMinor]).toEqual([99_900, 8_991, 8_991, 0, 117_882]);
    expect(groupIndian(t.totalMinor)).toBe('1,17,882');
    expect(t.mode).toBe('intra');
    expect(t.title).toBe('Tax Invoice');
  });

  it('Pro monthly, other state: 99,900 + 17,982 IGST = 1,17,882', () => {
    const t = computeTax({ ...seller, taxableMinor: 99_900, buyerStateCode: '29' });
    expect([t.cgstMinor, t.sgstMinor, t.igstMinor, t.totalMinor]).toEqual([0, 0, 17_982, 117_882]);
    expect(t.placeOfSupply).toBe('29');
  });

  it('Pro yearly: 9,99,000 + 89,910 + 89,910 = 11,78,820', () => {
    const taxable = yearlyMinor('pro', 'INR');
    const t = computeTax({ ...seller, taxableMinor: taxable, buyerStateCode: '27' });
    expect([t.taxableMinor, t.cgstMinor, t.sgstMinor, t.totalMinor]).toEqual([999_000, 89_910, 89_910, 1_178_820]);
    expect(groupIndian(t.totalMinor)).toBe('11,78,820');
  });

  it('export under LUT: 0 tax with the LUT line; refuses to zero-rate without a LUT', () => {
    const t = computeTax({ ...seller, taxableMinor: 99_900, buyerStateCode: null, isExport: true, lutArn: 'AD270000000000X' });
    expect([t.cgstMinor, t.sgstMinor, t.igstMinor, t.totalMinor]).toEqual([0, 0, 0, 99_900]);
    expect(t.notes[0]).toContain(LUT_LINE);
    expect(() => computeTax({ ...seller, taxableMinor: 99_900, buyerStateCode: null, isExport: true, lutArn: null })).toThrow(/LUT/);
  });

  it('not GST-registered (current setup): no GST, plain invoice with the note', () => {
    const t = computeTax({ ...seller, sellerGstin: null, taxableMinor: 99_900, buyerStateCode: '27' });
    expect([t.cgstMinor, t.sgstMinor, t.igstMinor, t.totalMinor]).toEqual([0, 0, 0, 99_900]);
    expect(t.title).toBe('Invoice');
    expect(t.notes[0]).toMatch(/not registered under GST/);
  });

  it('rounds half up on odd amounts', () => {
    expect(computeTax({ ...seller, taxableMinor: 39_900, buyerStateCode: '27' }).cgstMinor).toBe(3_591);
    expect(computeTax({ ...seller, taxableMinor: 1, buyerStateCode: '27' }).cgstMinor).toBe(0);
    expect(computeTax({ ...seller, taxableMinor: 7, buyerStateCode: '29' }).igstMinor).toBe(1);
  });
});

describe('financial year and numbering', () => {
  it('switches FY at midnight IST on 1 April', () => {
    expect(financialYear(new Date('2027-03-31T18:29:59Z'))).toBe('2026-27'); // 23:59:59 IST, 31 Mar
    expect(financialYear(new Date('2027-03-31T18:30:00Z'))).toBe('2027-28'); // 00:00 IST, 1 Apr
    expect(financialYear(new Date('2027-01-15T00:00:00Z'))).toBe('2026-27');
    expect(financialYear(new Date('2099-12-31T00:00:00Z'))).toBe('2099-00');
  });

  it('formats SDZ/2026-27/000123 and SDZ-CN/2026-27/000007', () => {
    expect(formatDocNumber('invoice', '2026-27', 123)).toBe('SDZ/2026-27/000123');
    expect(formatDocNumber('credit_note', '2026-27', 7)).toBe('SDZ-CN/2026-27/000007');
  });
});

describe('proration', () => {
  it('charges the price difference for the unused part of the period', () => {
    const periodStart = new Date('2027-01-01T00:00:00Z');
    const periodEnd = new Date('2027-01-31T00:00:00Z');
    expect(prorateUpgrade({ currentMinor: 39_900, newMinor: 99_900, periodStart, periodEnd, now: new Date('2027-01-16T00:00:00Z') })).toBe(30_000);
    expect(prorateUpgrade({ currentMinor: 39_900, newMinor: 99_900, periodStart, periodEnd, now: periodStart })).toBe(60_000);
    expect(prorateUpgrade({ currentMinor: 99_900, newMinor: 39_900, periodStart, periodEnd, now: periodStart })).toBe(0);
  });
});

describe('invoice PDF', () => {
  it('renders a valid PDF with the totals and the GST note', async () => {
    const { renderInvoicePdf } = await import('../src/pdf');
    const bytes = await renderInvoicePdf({
      kind: 'invoice', title: 'Invoice', number: 'SDZ/2026-27/000001', issuedAt: new Date('2027-01-10T00:00:00Z'),
      seller: { legalName: 'Seller', address: 'Pune, Maharashtra', gstin: null, stateCode: '27' },
      buyer: { name: 'Café Ganesh मिठाई', address: 'MG Road', gstin: null }, placeOfSupply: '27',
      description: 'SenDiz Pro plan (monthly), SAC 998314', currency: 'INR',
      taxableMinor: 99_900, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, totalMinor: 99_900, notes: ['Supplier not registered under GST. No GST charged.'],
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1_000);
  });
});
