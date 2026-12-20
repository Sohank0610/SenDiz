import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { splitRuns } from '../src/fonts';
import { renderReportPdf, type ReportData } from '../src/report';

const base: ReportData = {
  brandName: 'Pixel Agency',
  workspaceName: 'Chai Co',
  periodLabel: '1–30 Nov 2026',
  language: 'en',
  published: 42,
  failed: 1,
  impressions: 123456,
  engagements: 4321,
  engagementRate: 0.035,
  byPlatform: [{ platform: 'linkedin', posts: 20, impressions: 80000, engagements: 3000 }, { platform: 'x', posts: 22, impressions: 43456, engagements: 1321 }],
  topPosts: [{ platform: 'linkedin', text: 'दिवाली की शुभकामनाएँ! हमारी नई चाय श्रृंखला आज से उपलब्ध है।', engagements: 900, impressions: 12000 }, { platform: 'x', text: 'தீபாவளி வாழ்த்துக்கள்! புதிய தேநீர் இன்று முதல்.', engagements: 400, impressions: 9000 }],
  bestTimes: [{ weekday: 2, hour: 19, avgEngagements: 88.5 }, { weekday: 5, hour: 9, avgEngagements: 61 }],
};
const out = process.env.SENDIZ_WRITE_PDF;

describe('monthly report PDF (Phase 5 step 5)', () => {
  it('splits mixed-script text into per-script runs', () => {
    expect(splitRuns('Hi दिवाली 2026 தீபாவளி!').map((r) => [r.script, r.text])).toEqual([['latin', 'Hi '], ['deva', 'दिवाली '], ['latin', '2026 '], ['taml', 'தீபாவளி'], ['latin', '!']]);
  });

  it('Devanagari and Tamil reports render with embedded fonts', async () => {
    for (const language of ['hi', 'ta']) {
      const r = await renderReportPdf({ ...base, language }, { whiteLabel: false });
      if (out) writeFileSync(join(out, `report-${language}.pdf`), r.bytes);
      expect(r.bytes.byteLength).toBeGreaterThan(10_000);
      expect(r.drawn.join(' ')).toContain(language === 'hi' ? 'मासिक रिपोर्ट' : 'மாதாந்திர அறிக்கை');
      const doc = await PDFDocument.load(r.bytes);
      expect(doc.getTitle()).toContain(language === 'hi' ? 'मासिक रिपोर्ट' : 'மாதாந்திர அறிக்கை');
    }
  });

  it('white-label PDF contains no "SenDiz" anywhere', async () => {
    const r = await renderReportPdf(base, { whiteLabel: true });
    expect(r.drawn.join(' ')).not.toMatch(/sendiz/i);
    const doc = await PDFDocument.load(r.bytes);
    for (const v of [doc.getTitle(), doc.getProducer(), doc.getCreator(), doc.getAuthor()]) expect(v ?? '').not.toMatch(/sendiz/i);
    expect(Buffer.from(r.bytes).toString('latin1')).not.toMatch(/sendiz/i);
    const normal = await renderReportPdf(base, { whiteLabel: false });
    expect(normal.drawn.join(' ')).toMatch(/SenDiz/);
    if (out) writeFileSync(join(out, 'report-whitelabel.pdf'), r.bytes);
  });

  it('shows the not-enough-data note when best times are unavailable', async () => {
    const r = await renderReportPdf({ ...base, bestTimes: null }, { whiteLabel: false });
    expect(r.drawn.join(' ')).toMatch(/20 published posts/);
  });
});
