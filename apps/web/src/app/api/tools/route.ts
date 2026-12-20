import { AnthropicTransport, captions, suggestHashtags } from '@sendiz/ai';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { limit } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';
import { verifyTurnstile } from '@/lib/security/turnstile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const body = z.object({
  tool: z.enum(['caption-generator', 'hindi-caption-generator', 'hashtag-generator']),
  text: z.string().trim().min(3).max(600),
  language: z.enum(['en', 'hi', 'hinglish']).default('en'),
  platform: z.enum(['x', 'linkedin', 'instagram']).default('instagram'),
  turnstileToken: z.string().max(2048).optional(),
});

let transport: AnthropicTransport | null = null;

/**
 * Free AI tools (no account). Protected by Turnstile, 8 requests per IP per hour and a global
 * daily cap (TOOLS_DAILY_MAX, default 300) so the public page can't run up model costs.
 */
export async function POST(req: Request) {
  const ip = clientIp(req.headers);
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Write at least a few words (up to 600 characters).' }, { status: 400 });
  const v = parsed.data;
  if (!(await verifyTurnstile(v.turnstileToken, ip))) return NextResponse.json({ error: 'Please complete the check and try again.' }, { status: 403 });
  const mine = await limit('tools:ip', ip, 8, '1 h');
  if (!mine.success) return NextResponse.json({ error: `You've used the free tool a lot today. Try again in ${Math.ceil(mine.retryAfter / 60)} minutes, or sign up free for more.` }, { status: 429 });
  const all = await limit('tools:global', 'all', Number(process.env.TOOLS_DAILY_MAX ?? 300), '24 h');
  if (!all.success) return NextResponse.json({ error: 'The free tools are busy today. Sign up free to keep writing.' }, { status: 429 });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return NextResponse.json({ error: 'The AI tools are not available right now.' }, { status: 503 });
  transport ??= new AnthropicTransport(key);
  try {
    // The AI package's code for Hinglish (Hindi in Roman script) is 'hi-Latn'.
    const lang = v.language === 'hinglish' ? 'hi-Latn' : v.language;
    if (v.tool === 'hashtag-generator') {
      const r = await suggestHashtags(transport, { text: v.text, platform: v.platform, language: lang, max: 15, voice: null });
      return NextResponse.json({ hashtags: r.hashtags });
    }
    const language = v.tool === 'hindi-caption-generator' ? (lang === 'en' ? 'hi' : lang) : lang;
    const r = await captions(transport, { idea: v.text, language, platform: v.platform, voice: null });
    return NextResponse.json({ captions: r.variants.map((c) => (c.hashtags.length ? `${c.text}\n\n${c.hashtags.map((h) => `#${h}`).join(' ')}` : c.text)) });
  } catch (e) {
    console.error('public tool failed', (e as Error).message);
    return NextResponse.json({ error: 'Something went wrong. Try again in a moment.' }, { status: 502 });
  }
}
