import { AuthzError, requireRole } from '@sendiz/db';
import { invoices } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { storeInvoicePdf } from '@/lib/billing-service';
import { db } from '@/lib/db';
import { objectStore } from '@/lib/platform-env';

export const runtime = 'nodejs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Invoice PDF download: org owners and admins only (404 for anyone else). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const [inv] = await db().select().from(invoices).where(eq(invoices.id, id));
  // Invoices of a deleted organization are kept for tax law but no tenant can open them.
  if (!inv?.orgId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    await requireRole(db(), { userId: user.id, orgId: inv.orgId, minOrgRole: 'admin' });
  } catch (e) {
    if (e instanceof AuthzError) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    throw e;
  }
  if (inv.provider === 'paddle') return NextResponse.json({ error: 'Paddle issued this invoice; download it from the Paddle receipt email.' }, { status: 404 });
  const key = inv.pdfPath ?? (await storeInvoicePdf(inv.id));
  const bytes = await objectStore().get(key).catch(async () => objectStore().get(await storeInvoicePdf(inv.id)));
  return new NextResponse(bytes, {
    headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="${inv.number.replace(/\//g, '-')}.pdf"`, 'cache-control': 'private, no-store' },
  });
}
