import { openPortal, PORTAL_SESSION_HOURS, PortalError, signPortalSession } from '@sendiz/db';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { PORTAL_COOKIE, portalSecret } from '@/lib/portal';
import { limit } from '@/lib/security/rate-limit';
import { clientIp } from '@/lib/security/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST {token, password?}: exchange the portal link for a session cookie (12 h, this workspace only). */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const rl = await limit('portal:open', clientIp(req.headers), 20, '1 m');
  if (!rl.success) return NextResponse.json({ error: 'Too many attempts. Wait a minute.' }, { status: 429 });
  const form = await req.formData();
  const token = String(form.get('token') ?? '');
  const password = form.get('password') ? String(form.get('password')) : null;
  const back = new URL(`/portal/${encodeURIComponent(slug)}`, req.url);
  try {
    const a = await openPortal(db(), slug, token, password);
    const exp = Date.now() + PORTAL_SESSION_HOURS * 3_600_000;
    const res = NextResponse.redirect(back, 303);
    res.cookies.set(PORTAL_COOKIE, signPortalSession({ accessId: a.id, workspaceId: a.workspaceId, exp }, portalSecret()), {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: `/portal/${slug}`,
      maxAge: PORTAL_SESSION_HOURS * 3600,
    });
    return res;
  } catch (e) {
    const reason = e instanceof PortalError ? e.reason : 'invalid';
    back.searchParams.set('t', token);
    back.searchParams.set('error', reason);
    return NextResponse.redirect(back, 303);
  }
}
