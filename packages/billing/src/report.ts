/**
 * Monthly workspace report PDF (spec Phase 5 step 5). Embedded Noto fonts, labels in the
 * workspace language, white-label on Agency: no "SenDiz" anywhere (text, title, producer,
 * creator). Returns the strings drawn so tests can assert on content.
 */
import { PDFDocument, rgb } from 'pdf-lib';
import { FontSet } from './fonts';

export interface ReportData {
  brandName: string; // agency (white-label) or workspace name
  workspaceName: string;
  periodLabel: string; // e.g. "1 Nov 2026 – 30 Nov 2026"
  language: string; // workspace primary language
  published: number;
  failed: number;
  impressions: number;
  engagements: number;
  engagementRate: number | null;
  byPlatform: { platform: string; posts: number; impressions: number; engagements: number }[];
  topPosts: { platform: string; text: string; engagements: number; impressions: number }[];
  bestTimes: { weekday: number; hour: number; avgEngagements: number }[] | null;
}

type Labels = {
  title: string; published: string; impressions: string; engagements: string; rate: string;
  byPlatform: string; platform: string; posts: string; topPosts: string; bestTimes: string;
  notEnough: string; preparedFor: string; failed: string;
};

const EN: Labels = {
  title: 'Monthly report', published: 'Posts published', impressions: 'Impressions', engagements: 'Engagements', rate: 'Engagement rate',
  byPlatform: 'By platform', platform: 'Platform', posts: 'Posts', topPosts: 'Top posts', bestTimes: 'Best times to post',
  notEnough: 'Not enough data yet: this needs 20 published posts with results.', preparedFor: 'Prepared for', failed: 'Failed posts',
};
const LABELS: Record<string, Labels> = {
  en: EN,
  'hi-Latn': EN,
  hi: {
    title: 'मासिक रिपोर्ट', published: 'प्रकाशित पोस्ट', impressions: 'इंप्रेशन', engagements: 'एंगेजमेंट', rate: 'एंगेजमेंट दर',
    byPlatform: 'प्लैटफ़ॉर्म के अनुसार', platform: 'प्लैटफ़ॉर्म', posts: 'पोस्ट', topPosts: 'सबसे अच्छी पोस्ट', bestTimes: 'पोस्ट करने का सबसे अच्छा समय',
    notEnough: 'अभी पर्याप्त डेटा नहीं है: इसके लिए नतीजों वाली 20 प्रकाशित पोस्ट चाहिए।', preparedFor: 'के लिए तैयार', failed: 'असफल पोस्ट',
  },
  mr: {
    title: 'मासिक अहवाल', published: 'प्रकाशित पोस्ट', impressions: 'इंप्रेशन', engagements: 'एंगेजमेंट', rate: 'एंगेजमेंट दर',
    byPlatform: 'प्लॅटफॉर्मनुसार', platform: 'प्लॅटफॉर्म', posts: 'पोस्ट', topPosts: 'सर्वोत्तम पोस्ट', bestTimes: 'पोस्ट करण्याची सर्वोत्तम वेळ',
    notEnough: 'अजून पुरेसा डेटा नाही: यासाठी निकालांसह 20 प्रकाशित पोस्ट लागतात.', preparedFor: 'यांच्यासाठी', failed: 'अयशस्वी पोस्ट',
  },
  ta: {
    title: 'மாதாந்திர அறிக்கை', published: 'வெளியிடப்பட்ட பதிவுகள்', impressions: 'இம்ப்ரெஷன்கள்', engagements: 'ஈடுபாடுகள்', rate: 'ஈடுபாட்டு விகிதம்',
    byPlatform: 'தளவாரியாக', platform: 'தளம்', posts: 'பதிவுகள்', topPosts: 'சிறந்த பதிவுகள்', bestTimes: 'பதிவிட சிறந்த நேரம்',
    notEnough: 'இன்னும் போதுமான தரவு இல்லை: முடிவுகளுடன் 20 வெளியிடப்பட்ட பதிவுகள் தேவை.', preparedFor: 'இவருக்காக', failed: 'தோல்வியடைந்த பதிவுகள்',
  },
};
const LOCALE: Record<string, string> = { en: 'en-IN', 'hi-Latn': 'en-IN', hi: 'hi-IN', mr: 'mr-IN', ta: 'ta-IN', te: 'te-IN', bn: 'bn-IN', gu: 'gu-IN', kn: 'kn-IN' };

export function reportLabels(language: string): Labels {
  return LABELS[language] ?? EN;
}

export async function renderReportPdf(d: ReportData, o: { whiteLabel: boolean; brandColor?: string | null }): Promise<{ bytes: Uint8Array; drawn: string[] }> {
  const L = reportLabels(d.language);
  const locale = LOCALE[d.language] ?? 'en-IN';
  const num = new Intl.NumberFormat(locale);
  const pdf = await PDFDocument.create();
  const producer = o.whiteLabel ? d.brandName : 'SenDiz';
  pdf.setTitle(`${d.workspaceName} · ${L.title} · ${d.periodLabel}`);
  pdf.setAuthor(d.brandName);
  pdf.setProducer(producer);
  pdf.setCreator(producer);
  const fonts = new FontSet(pdf);
  const drawn: string[] = [];
  const accent = parseHex(o.brandColor) ?? rgb(0, 0.55, 0.62);
  let page = pdf.addPage([595.28, 841.89]);
  let y = 790;
  const ensure = (h: number) => {
    if (y - h < 60) {
      page = pdf.addPage([595.28, 841.89]);
      y = 790;
    }
  };
  const text = async (s: string, x: number, size = 10, bold = false, color = rgb(0.12, 0.12, 0.14)) => {
    drawn.push(s);
    return fonts.draw(page, s, { x, y, size, bold, color });
  };

  page.drawRectangle({ x: 0, y: 812, width: 595.28, height: 30, color: accent });
  await text(d.brandName, 40, 18, true);
  y -= 26;
  await text(`${L.title} · ${d.periodLabel}`, 40, 12);
  y -= 16;
  await text(`${L.preparedFor}: ${d.workspaceName}`, 40, 10, false, rgb(0.4, 0.4, 0.45));
  y -= 36;

  const kpis: [string, string][] = [
    [L.published, num.format(d.published)],
    [L.impressions, num.format(d.impressions)],
    [L.engagements, num.format(d.engagements)],
    [L.rate, d.engagementRate === null ? '-' : `${(d.engagementRate * 100).toFixed(1)}%`],
  ];
  for (const [i, [label, value]] of kpis.entries()) {
    const x = 40 + i * 130;
    page.drawRectangle({ x: x - 6, y: y - 34, width: 122, height: 52, borderColor: rgb(0.85, 0.85, 0.88), borderWidth: 0.6 });
    const save = y;
    await text(value, x, 18, true, accent);
    y -= 22;
    await text(label, x, 8, false, rgb(0.4, 0.4, 0.45));
    y = save;
  }
  y -= 60;
  if (d.failed > 0) {
    await text(`${L.failed}: ${num.format(d.failed)}`, 40, 9, false, rgb(0.7, 0.2, 0.25));
    y -= 20;
  }

  await text(L.byPlatform, 40, 13, true);
  y -= 20;
  await text(L.platform, 40, 9, true);
  await text(L.posts, 250, 9, true);
  await text(L.impressions, 330, 9, true);
  await text(L.engagements, 440, 9, true);
  y -= 15;
  for (const p of d.byPlatform) {
    ensure(15);
    await text(p.platform, 40);
    await text(num.format(p.posts), 250);
    await text(num.format(p.impressions), 330);
    await text(num.format(p.engagements), 440);
    y -= 15;
  }
  y -= 18;

  ensure(40);
  await text(L.topPosts, 40, 13, true);
  y -= 20;
  for (const p of d.topPosts) {
    const lines = (await fonts.wrap(p.text, 380, 10)).slice(0, 3);
    ensure(16 + lines.length * 14);
    await text(p.platform, 40, 9, true, accent);
    await text(`${num.format(p.engagements)} · ${num.format(p.impressions)}`, 440, 9, false, rgb(0.4, 0.4, 0.45));
    for (const l of lines) {
      y -= 14;
      await text(l, 40);
    }
    y -= 20;
  }

  y -= 10;
  ensure(60);
  await text(L.bestTimes, 40, 13, true);
  y -= 20;
  if (!d.bestTimes) {
    await text(L.notEnough, 40, 10, false, rgb(0.4, 0.4, 0.45));
  } else {
    const wd = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
    for (const b of d.bestTimes) {
      ensure(15);
      // 2023-01-01 was a Sunday: weekday index 0.
      const day = wd.format(new Date(Date.UTC(2023, 0, 1 + b.weekday, 12)));
      await text(`${day} ${String(b.hour).padStart(2, '0')}:00`, 40);
      await text(`${b.avgEngagements} ${L.engagements}`, 250, 10, false, rgb(0.4, 0.4, 0.45));
      y -= 15;
    }
  }
  if (!o.whiteLabel) {
    y = 40;
    await text('SenDiz · Plan it. Schedule it. SenDiz it.', 40, 8, false, rgb(0.55, 0.55, 0.6));
  }
  return { bytes: await pdf.save(), drawn };
}

function parseHex(hex: string | null | undefined) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return null;
  const v = parseInt(m[1]!, 16);
  return rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}
