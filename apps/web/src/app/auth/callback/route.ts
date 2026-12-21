import { NextResponse } from 'next/server';
import { currentConsents, getDb, recordConsent, writeAudit } from '@sendiz/db';
import { clientIp } from '@/lib/security/request';
import { supabaseServer } from '@/lib/supabase/server';

/** Only same-site relative paths are allowed as post-login destinations (no open redirect). */
function safeNext(next: string | null): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/app';
  return next;
}

/** OAuth (Google, Apple) and email-confirmation return URL: exchanges the PKCE code. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const next = safeNext(url.searchParams.get('next'));
  const base = process.env.APP_URL ?? url.origin;
  if (!code) return NextResponse.redirect(new URL('/login?error=missing_code', base));
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return NextResponse.redirect(new URL('/login?error=oauth', base));
  await writeAudit(getDb(), {
    action: 'auth.login',
    actorUserId: data.user.id,
    meta: { method: data.user.app_metadata?.provider ?? 'oauth' },
    ip: clientIp(req.headers),
  });
  // New accounts arriving from the sign-up page via Google/Apple accepted the terms shown there.
  if (next === '/onboarding') {
    const { latest } = await currentConsents(getDb(), 'user', data.user.id);
    if (!latest.has('terms')) {
      const subject = { subjectType: 'user' as const, subjectId: data.user.id, source: 'signup_oauth', ip: clientIp(req.headers) };
      await recordConsent(getDb(), { ...subject, purpose: 'terms', granted: true });
      await recordConsent(getDb(), { ...subject, purpose: 'privacy', granted: true });
    }
  }
  return NextResponse.redirect(new URL(next, base));
}
