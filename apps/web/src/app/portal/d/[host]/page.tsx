import { workspaceByDomain } from '@sendiz/db';
import { notFound, redirect } from 'next/navigation';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Custom portal domain (Agency): the middleware rewrites "/" on a verified client domain here. */
export default async function DomainPortal({ params, searchParams }: { params: Promise<{ host: string }>; searchParams: Promise<{ t?: string }> }) {
  const { host } = await params;
  const sp = await searchParams;
  const ws = await workspaceByDomain(db(), decodeURIComponent(host));
  if (!ws) notFound();
  redirect(`/portal/${ws.slug}${sp.t ? `?t=${encodeURIComponent(sp.t)}` : ''}`);
}
