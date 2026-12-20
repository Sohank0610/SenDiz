/**
 * GST engine (spec B8). Amounts are integer paise. 18% on SAC 998314:
 *  - seller and buyer in the same state: CGST 9% + SGST 9%
 *  - different states: IGST 18%
 *  - export under LUT: 0% with the LUT line on the invoice
 *  - seller not GST-registered: no GST at all (plain invoice)
 */
export const GST_RATE_BPS = 1_800; // 18.00%
export const SAC_CODE = '998314';
export const LUT_LINE = 'Supply meant for export under LUT without payment of IGST';
export const UNREGISTERED_LINE = 'Supplier not registered under GST. No GST charged.';

export type TaxMode = 'intra' | 'inter' | 'export_lut' | 'unregistered';

export interface TaxInput {
  taxableMinor: number;
  /** The seller's GSTIN; null/empty = not registered. */
  sellerGstin: string | null;
  sellerStateCode: string;
  /** Place of supply: the buyer's state code (2 digits); null for exports. */
  buyerStateCode: string | null;
  isExport: boolean;
  /** LUT ARN on file (needed to zero-rate exports). */
  lutArn: string | null;
}

export interface TaxBreakdown {
  mode: TaxMode;
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  totalMinor: number;
  placeOfSupply: string | null;
  /** Line(s) the invoice must print. */
  notes: string[];
  /** "Tax Invoice" when GST-registered, else "Invoice". */
  title: 'Tax Invoice' | 'Invoice';
}

/** Half-up rounding of a basis-point percentage of an integer amount. */
function pct(amount: number, bps: number): number {
  return Math.floor((amount * bps + 5_000) / 10_000);
}

export function computeTax(i: TaxInput): TaxBreakdown {
  if (!Number.isInteger(i.taxableMinor) || i.taxableMinor < 0) throw new Error('taxableMinor must be a non-negative integer');
  const base = { taxableMinor: i.taxableMinor, cgstMinor: 0, sgstMinor: 0, igstMinor: 0 };
  if (!i.sellerGstin?.trim()) {
    return { ...base, mode: 'unregistered', totalMinor: i.taxableMinor, placeOfSupply: i.buyerStateCode, notes: [UNREGISTERED_LINE], title: 'Invoice' };
  }
  if (i.isExport) {
    if (!i.lutArn?.trim()) throw new Error('Exports without a LUT must charge IGST; set LUT_ARN or bill in USD via Paddle.');
    return { ...base, mode: 'export_lut', totalMinor: i.taxableMinor, placeOfSupply: null, notes: [`${LUT_LINE} (LUT ARN ${i.lutArn.trim()})`], title: 'Tax Invoice' };
  }
  const pos = i.buyerStateCode ?? i.sellerStateCode;
  if (pos === i.sellerStateCode) {
    const half = pct(i.taxableMinor, GST_RATE_BPS / 2);
    return { ...base, mode: 'intra', cgstMinor: half, sgstMinor: half, totalMinor: i.taxableMinor + 2 * half, placeOfSupply: pos, notes: [], title: 'Tax Invoice' };
  }
  const igst = pct(i.taxableMinor, GST_RATE_BPS);
  return { ...base, mode: 'inter', igstMinor: igst, totalMinor: i.taxableMinor + igst, placeOfSupply: pos, notes: [], title: 'Tax Invoice' };
}

/** Indian financial year label for an instant, in IST: 1 Apr 2026 .. 31 Mar 2027 = "2026-27". */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000); // UTC+5:30, no DST
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export type DocKind = 'invoice' | 'credit_note';
export function formatDocNumber(kind: DocKind, fy: string, seq: number): string {
  return `${kind === 'invoice' ? 'SDZ' : 'SDZ-CN'}/${fy}/${String(seq).padStart(6, '0')}`;
}

/** Indian digit grouping for paise amounts, e.g. 117882 -> "1,17,882". */
export function groupIndian(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n);
}

/**
 * Proration for an immediate upgrade: the unused share of the current price is credited and the
 * new price charged for the rest of the period. Returns the amount due now (>= 0).
 */
export function prorateUpgrade(opts: { currentMinor: number; newMinor: number; periodStart: Date; periodEnd: Date; now: Date }): number {
  const total = opts.periodEnd.getTime() - opts.periodStart.getTime();
  if (total <= 0) return Math.max(0, opts.newMinor - opts.currentMinor);
  const left = Math.min(Math.max(opts.periodEnd.getTime() - opts.now.getTime(), 0), total);
  const due = ((opts.newMinor - opts.currentMinor) * left) / total;
  return Math.max(0, Math.round(due));
}
