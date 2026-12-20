/**
 * Invoice and credit-note PDFs (server-only). pdf-lib with the standard Helvetica font; text is
 * reduced to the font's character set (Latin). Indic-script PDFs (reports) arrive in Phase 5
 * with embedded Noto fonts.
 */
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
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

/** Keep characters Helvetica (WinAnsi) can draw. */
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
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 800;
  const text = (s: string, x: number, size = 10, f = font) => page.drawText(winAnsi(s), { x, y, size, font: f, color: rgb(0.1, 0.1, 0.12) });
  const line = () => page.drawLine({ start: { x: 40, y: y + 4 }, end: { x: 555, y: y + 4 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.82) });
  const wrap = (s: string, max = 90) => winAnsi(s).split('\n').flatMap((p) => p.match(new RegExp(`.{1,${max}}(\\s|$)`, 'g')) ?? [p]);

  text(d.title, 40, 20, bold);
  text(d.number, 400, 11, bold);
  y -= 16;
  text(`Date: ${d.issuedAt.toISOString().slice(0, 10)}`, 400);
  y -= 28;

  text('From', 40, 9, bold);
  text('Bill to', 310, 9, bold);
  y -= 14;
  const left = [d.seller.legalName, ...wrap(d.seller.address, 45), d.seller.gstin ? `GSTIN: ${d.seller.gstin}` : 'Not registered under GST', `State: ${GST_STATES[d.seller.stateCode] ?? d.seller.stateCode} (${d.seller.stateCode})`];
  const right = [d.buyer.name, ...wrap(d.buyer.address ?? '', 45), ...(d.buyer.gstin ? [`GSTIN: ${d.buyer.gstin}`] : []), ...(d.placeOfSupply ? [`Place of supply: ${GST_STATES[d.placeOfSupply] ?? d.placeOfSupply} (${d.placeOfSupply})`] : [])];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i]) text(left[i]!.trim(), 40);
    if (right[i]) text(right[i]!.trim(), 310);
    y -= 13;
  }
  if (d.againstInvoice) {
    y -= 6;
    text(`Against invoice ${d.againstInvoice}`, 40);
    y -= 13;
  }

  y -= 16;
  line();
  text('Description', 40, 9, bold);
  text('SAC', 380, 9, bold);
  text('Amount', 470, 9, bold);
  y -= 16;
  for (const [i, l] of wrap(d.description, 60).entries()) {
    text(l.trim(), 40);
    if (i === 0) {
      text(SAC_CODE, 380);
      text(money(d.taxableMinor, d.currency), 470);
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
    text(label, 330);
    text(money(v, d.currency), 470);
    y -= 14;
  }
  text('Total', 330, 11, bold);
  text(money(d.totalMinor, d.currency), 470, 11, bold);
  y -= 30;
  for (const n of d.notes) {
    for (const l of wrap(n)) {
      text(l.trim(), 40, 9);
      y -= 12;
    }
  }
  y -= 10;
  text('This is a computer-generated document and does not need a signature.', 40, 8);
  return pdf.save();
}
