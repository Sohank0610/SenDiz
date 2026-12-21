import { metaDeletionStatus } from '@sendiz/db';
import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalPage, LegalSection } from '@/components/marketing/legal-page';
import { db } from '@/lib/db';

export const metadata: Metadata = {
  title: 'Data deletion',
  description: 'How to delete your SenDiz data, and the status of a deletion requested through Facebook, Instagram or Threads.',
  alternates: { canonical: '/data-deletion' },
};

export const dynamic = 'force-dynamic';

export default async function DataDeletionPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  const status = code ? await metaDeletionStatus(db(), code) : null;
  return (
    <LegalPage
      title="Data deletion"
      intro="You can remove SenDiz's access to your social accounts, or delete your SenDiz account and data, at any time."
    >
      {code && (
        <div className="glass flex flex-col gap-2 rounded-lg p-6" role="status">
          <p className="text-sm text-foreground/60">Confirmation code {code}</p>
          {status ? (
            <p className="text-lg">
              {status.status === 'completed'
                ? `Done. ${status.channelsRemoved} connected account${status.channelsRemoved === 1 ? '' : 's'} and their access tokens were deleted on ${status.completedAt?.toISOString().slice(0, 10)}.`
                : 'We received your request and are processing it.'}
            </p>
          ) : (
            <p className="text-lg">We could not find a request with this code. Check the link, or contact our grievance officer.</p>
          )}
        </div>
      )}
      <LegalSection id="meta" title="Removed SenDiz from Facebook, Instagram or Threads?">
        <p>
          When you remove SenDiz in your Facebook, Instagram or Threads settings, Meta tells us, and we immediately delete the accounts you connected and their access tokens. Posts already
          published on those networks stay there; delete them on the network itself.
        </p>
      </LegalSection>
      <LegalSection id="account" title="Delete your SenDiz account or organization">
        <p>
          Signed-in users can download their data and request deletion in <strong>Settings → Privacy</strong> (your account) or <strong>Settings → Organization</strong> (an
          organization, owners only). Everything is permanently deleted 30 days after the request; you can cancel until then. Invoices are kept as tax law requires.
        </p>
        <p>
          Can&apos;t sign in? Write to our <Link className="text-primary underline" href="/grievance">grievance officer</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
