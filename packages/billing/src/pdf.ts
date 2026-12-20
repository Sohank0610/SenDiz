/**
 * Invoice and credit-note PDFs (server-only). pdf-lib with embedded Noto fonts, so buyer names
 * and addresses in Indian scripts print correctly (fonts.ts).
 */
import { PDFDocument, rgb } from 'pdf-lib';
import { FontSet } from './fonts';
import { groupIndian, SAC_CODE } from './gst';
import { GST_STATES } from './gstin';

export interface InvoiceDoc {
  kind: 'invoice' | 'credit_note';
  title: string;
  number: string;
  issuedAt: Date;
  seller: { legalName: string; address: string; gstin: string | null; stateCode: string };
  buyer: { name: string; address: string | null; gstin: string | null };
  placeOfSupply: string | null;
  description: string;
  currency: 'INR' | 'USD';
  taxableMinor: number;
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  totalMinor: number;
  notes: string[];
  /** Credit notes: the invoice they refer to. */
  againstInvoice?: string;
}

/** Keep characters Helvetica (WinAnsi) can draw. Kept for plain-text exports; PDFs use Noto. */
export function winAnsi(s: string): string {
  return s.normalize('NFKD').replace(/[^\x20-\x7E\u00A0-\u00FF\n]/g, (c) => (c === '\u2013' || c === '\u2014' ? '-' : '?'));
}

function money(minor: number, currency: 'INR' | 'USD'): string {
  const major = minor / 100;
  if (currency === 'INR') {
    const [r, p] = major.toFixed(2).split('.');
    return `INR ${groupIndian(Number(r))}.${p}`;
  }
  return `USD ${major.toFixed(2)}`;
}

export async function renderInvoicePdf(d: InvoiceDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${d.title} ${d.number}`);
  pdf.setProducer('SenDiz');
  const page = pdf.addPage([595.28, 841.89]); // A4
  const fonts = new FontSet(pdf);
  const bold = true;
  let y = 800;
  const text = (s: string, x: number, size = 10, b = false) => fonts.draw(page, s, { x, y, size, bold: b, color: rgb(0.1, 0.1, 0.12) });
  const line = () => page.drawLine({ start: { x: 40, y: y + 4 }, end: { x: 555, y: y + 4 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.82) });
  // Wrap by measured width (roughly 5.4 pt per character at 10 pt).
  const wrap = (s: string, maxChars = 90, size = 10) => fonts.wrap(s, maxChars * 5.4, size);

  await text(d.title, 40, 20, bold);
  await text(d.number, 400, 11, bold);
  y -= 16;
  await text(`Date: ${d.issuedAt.toISOString().slice(0, 10)}`, 400);
  y -= 28;

  await text('From', 40, 9, bold);
  await text('Bill to', 310, 9, bold);
  y -= 14;
  const left = [d.seller.legalName, ...await wrap(d.seller.address, 45), d.seller.gstin ? `GSTIN: ${d.seller.gstin}` : 'Not registered under GST', `State: ${GST_STATES[d.seller.stateCode] ?? d.seller.stateCode} (${d.seller.stateCode})`];
  const right = [d.buyer.name, ...await wrap(d.buyer.address ?? '', 45), ...(d.buyer.gstin ? [`GSTIN: ${d.buyer.gstin}`] : []), ...(d.placeOfSupply ? [`Place of supply: ${GST_STATES[d.placeOfSupply] ?? d.placeOfSupply} (${d.placeOfSupply})`] : [])];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i]) await text(left[i]!.trim(), 40);
    if (right[i]) await text(right[i]!.trim(), 310);
    y -= 13;
  }
  if (d.againstInvoice) {
    y -= 6;
    await text(`Against invoice ${d.againstInvoice}`, 40);
    y -= 13;
  }

  y -= 16;
  line();
  await text('Description', 40, 9, bold);
  await text('SAC', 380, 9, bold);
  await text('Amount', 470, 9, bold);
  y -= 16;
  for (const [i, l] of (await wrap(d.description, 60)).entries()) {
    await text(l.trim(), 40);
    if (i === 0) {
      await text(SAC_CODE, 380);
      await text(money(d.taxableMinor, d.currency), 470);
    }
    y -= 13;
  }
  y -= 8;
  line();
  const rows: Array<[string, number]> = [['Taxable value', d.taxableMinor]];
  if (d.cgstMinor) rows.push(['CGST 9%', d.cgstMinor]);
  if (d.sgstMinor) rows.push(['SGST 9%', d.sgstMinor]);
  if (d.igstMinor) rows.push(['IGST 18%', d.igstMinor]);
  for (const [label, v] of rows) {
    await text(label, 330);
    await text(money(v, d.currency), 470);
    y -= 14;
  }
  await text('Total', 330, 11, bold);
  await text(money(d.totalMinor, d.currency), 470, 11, bold);
  y -= 30;
  for (const n of d.notes) {
    for (const l of await wrap(n, 90, 9)) {
      await text(l.trim(), 40, 9);
      y -= 12;
    }
  }
  y -= 10;
  await text('This is a computer-generated document and does not need a signature.', 40, 8);
  return pdf.save();
}
