/**
 * Embedded Noto fonts for PDFs (reports and invoices) with correct Indic shaping.
 *
 * pdf-lib draws text through @pdf-lib/fontkit's layout engine, whose Indic shaper reorders
 * matras and forms conjuncts (verified for Devanagari and Tamil). Its shaper is written with
 * generators compiled for regenerator-runtime, hence the import below.
 *
 * Text is split into runs per script and each run is drawn with its own font. Fonts are
 * embedded lazily and subset, so a Latin-only invoice carries only Noto Sans.
 * Fonts: SIL Open Font License 1.1 (fonts/OFL.txt).
 */
import 'regenerator-runtime/runtime';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fontkit from '@pdf-lib/fontkit';
import { rgb, type PDFDocument, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';

export type Script = 'latin' | 'deva' | 'beng' | 'gujr' | 'taml' | 'telu' | 'knda';

const FILES: Record<Script, string> = {
  latin: 'NotoSans',
  deva: 'NotoSansDevanagari',
  beng: 'NotoSansBengali',
  gujr: 'NotoSansGujarati',
  taml: 'NotoSansTamil',
  telu: 'NotoSansTelugu',
  knda: 'NotoSansKannada',
};

let resolvedDir: string | null = null;
const FONTS_REL = ['..', 'fonts', ''].join('/');

/**
 * Where the .ttf files live: SENDIZ_FONTS_DIR (worker image), next to this package (dev, tests),
 * or the monorepo path relative to the app's working directory (Next.js bundles this module, so
 * import.meta.url no longer points at the package; next.config traces the fonts in).
 */
export function fontsDir(): string {
  if (resolvedDir) return resolvedDir;
  const candidates = [
    process.env.SENDIZ_FONTS_DIR,
    // A variable (not a literal) so bundlers don't try to treat the folder as an asset import.
    (() => { try { return fileURLToPath(new URL(FONTS_REL, import.meta.url)); } catch { return undefined; } })(),
    join(process.cwd(), 'packages', 'billing', 'fonts'),
    join(process.cwd(), '..', '..', 'packages', 'billing', 'fonts'),
  ].filter((d): d is string => !!d);
  resolvedDir = candidates.find((d) => existsSync(join(d, 'NotoSans-Regular.ttf'))) ?? candidates[0]!;
  return resolvedDir;
}

export function scriptOf(cp: number): Script | null {
  if (cp >= 0x0900 && cp <= 0x097f) return 'deva';
  if (cp >= 0xa8e0 && cp <= 0xa8ff) return 'deva'; // Devanagari Extended
  if (cp >= 0x0980 && cp <= 0x09ff) return 'beng';
  if (cp >= 0x0a80 && cp <= 0x0aff) return 'gujr';
  if (cp >= 0x0b80 && cp <= 0x0bff) return 'taml';
  if (cp >= 0x0c00 && cp <= 0x0c7f) return 'telu';
  if (cp >= 0x0c80 && cp <= 0x0cff) return 'knda';
  // Neutral (sticks to the surrounding run): whitespace, joiners and danda. Everything else
  // (digits, punctuation, symbols like · – ₹) is drawn with Noto Sans, which has those glyphs.
  if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0xa0 || cp === 0x200c || cp === 0x200d || cp === 0x0964 || cp === 0x0965) return null;
  return 'latin';
}

/** Drop what no embedded font can draw (emoji, variation selectors, control characters). */
export function cleanForPdf(s: string): string {
  return s.replace(/\p{Extended_Pictographic}|[\uFE00-\uFE0F]|(?!\n)\p{Cc}/gu, '');
}

export function splitRuns(text: string): { script: Script; text: string }[] {
  const runs: { script: Script; text: string }[] = [];
  let cur: { script: Script | null; text: string } = { script: null, text: '' };
  for (const ch of cleanForPdf(text)) {
    const s = scriptOf(ch.codePointAt(0)!);
    if (s === null || s === cur.script || cur.script === null) {
      cur.text += ch;
      if (s !== null) cur.script = s;
    } else {
      runs.push({ script: cur.script, text: cur.text });
      cur = { script: s, text: ch };
    }
  }
  if (cur.text) runs.push({ script: cur.script ?? 'latin', text: cur.text });
  return runs;
}

const cache = new Map<string, Uint8Array>();
function bytes(script: Script, bold: boolean): Uint8Array {
  const name = `${FILES[script]}-${bold ? 'Bold' : 'Regular'}.ttf`;
  let b = cache.get(name);
  if (!b) {
    b = readFileSync(join(fontsDir(), name));
    cache.set(name, b);
  }
  return b;
}

export class FontSet {
  private fonts = new Map<string, Promise<PDFFont>>();
  constructor(private readonly pdf: PDFDocument) {
    pdf.registerFontkit(fontkit);
  }

  font(script: Script, bold = false): Promise<PDFFont> {
    const key = `${script}:${bold}`;
    let f = this.fonts.get(key);
    if (!f) {
      f = this.pdf.embedFont(bytes(script, bold), { subset: true });
      this.fonts.set(key, f);
    }
    return f;
  }

  async width(text: string, size: number, bold = false): Promise<number> {
    let w = 0;
    for (const r of splitRuns(text)) w += (await this.font(r.script, bold)).widthOfTextAtSize(r.text, size);
    return w;
  }

  /** Draw mixed-script text on one line; returns the width drawn. */
  async draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; bold?: boolean; color?: RGB }): Promise<number> {
    let x = o.x;
    for (const r of splitRuns(text)) {
      const f = await this.font(r.script, !!o.bold);
      page.drawText(r.text, { x, y: o.y, size: o.size, font: f, color: o.color ?? rgb(0.1, 0.1, 0.12) });
      x += f.widthOfTextAtSize(r.text, o.size);
    }
    return x - o.x;
  }

  /** Greedy word wrap by measured width (keeps existing line breaks). */
  async wrap(text: string, maxWidth: number, size: number, bold = false): Promise<string[]> {
    const out: string[] = [];
    for (const para of cleanForPdf(text).split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        const next = line + word;
        if (line && (await this.width(next.trimEnd(), size, bold)) > maxWidth) {
          out.push(line.trimEnd());
          line = word.trimStart();
        } else line = next;
      }
      out.push(line.trimEnd());
    }
    return out;
  }
}
