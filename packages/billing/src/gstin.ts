/** GSTIN validation (spec B8): 15 chars, format, mod-36 checksum, state code prefix. */
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORMAT = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function gstinChecksumChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const value = CHARS.indexOf(first14[i]!);
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36]!;
}

export type GstinCheck = { ok: true; stateCode: string } | { ok: false; error: string };

export function validateGstin(raw: string, billingStateCode?: string | null): GstinCheck {
  const g = raw.trim().toUpperCase();
  if (g.length !== 15) return { ok: false, error: 'GSTIN must be 15 characters.' };
  if (!FORMAT.test(g)) return { ok: false, error: 'GSTIN format is not valid.' };
  if (gstinChecksumChar(g.slice(0, 14)) !== g[14]) {
    return { ok: false, error: 'GSTIN checksum does not match. Please re-check it.' };
  }
  const stateCode = g.slice(0, 2);
  if (billingStateCode && stateCode !== billingStateCode) {
    return { ok: false, error: `GSTIN state code ${stateCode} does not match the billing state ${billingStateCode}.` };
  }
  return { ok: true, stateCode };
}

/** GST state codes (first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
  '97': 'Other Territory',
};
