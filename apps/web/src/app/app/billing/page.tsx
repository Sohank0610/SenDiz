import { PACKS, PLANS, currencyForCountry, formatMinor, marketForCountry, yearlyMinor } from '@sendiz/billing';
import { mainSubscription, usageSummary, withUser } from '@sendiz/db';
import { creditNotes, invoices, organizations } from '@sendiz/db/schema';
import { desc, eq } from '@sendiz/db/orm';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@sendiz/ui';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth';
import { db } from '@/lib/db';
import { getCurrentOrg } from '@/lib/tenancy';
import { BillingActions } from '@/components/billing/billing-actions';
import { UsageMeters } from '@/components/billing/usage-meters';

export const metadata = { title: 'Plan and usage' };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ pack?: string }> }) {
  const user = await requireUser();
  const current = await getCurrentOrg(user.id);
  if (!current) redirect('/onboarding'); // the page renders alongside the layout, which redirects too
  const canManage = current.role === 'owner' || current.role === 'admin';
  const [org] = await withUser(db(), user.id, (tx) => tx.select().from(organizations).where(eq(organizations.id, current.id)));
  const [usage, sub] = await Promise.all([usageSummary(db(), current.id), mainSubscription(db(), current.id)]);
  // Invoices and credit notes are visible to owners and admins (RLS enforces the same).
  const [invs, notes] = canManage
    ? await Promise.all([
        withUser(db(), user.id, (tx) => tx.select().from(invoices).where(eq(invoices.orgId, current.id)).orderBy(desc(invoices.issuedAt)).limit(50)),
        withUser(db(), user.id, (tx) => tx.select().from(creditNotes).where(eq(creditNotes.orgId, current.id)).orderBy(desc(creditNotes.issuedAt)).limit(50)),
      ])
    : [[], []];
  const currency = currencyForCountry(org!.country);
  const market = marketForCountry(org!.country);
  const trial = org!.trialEndsAt && org!.trialEndsAt > new Date();
  const taxNote = currency === 'INR' ? (process.env.SELLER_GSTIN ? 'Prices before 18% GST.' : 'No GST is charged.') : 'Taxes are added at checkout by Paddle.';

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{PLANS[usage.plan].name} plan</CardTitle>
          <CardDescription>
            {trial ? `Pro trial until ${org!.trialEndsAt!.toLocaleDateString()}. ` : ''}
            {sub ? `Paid ${sub.interval === 'year' ? 'yearly' : 'monthly'} via ${sub.provider === 'razorpay' ? 'Razorpay (UPI, cards, netbanking)' : 'Paddle'}${sub.currentPeriodEnd ? `, renews ${sub.currentPeriodEnd.toLocaleDateString()}` : ''}${sub.status === 'past_due' ? '. Payment overdue: update your payment method in the provider email.' : '.'} ` : ''}
            Usage for the month starting {usage.periodStart} (UTC).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <UsageMeters usage={usage} />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <BillingActions
            orgId={org!.id}
            orgName={org!.name}
            canManage={canManage}
            currentPlan={org!.plan}
            hasSubscription={Boolean(sub)}
            scheduledPlan={sub?.scheduledPlan ?? null}
            cancelAtPeriodEnd={sub?.cancelAtPeriodEnd ?? false}
            highlightPack={(await searchParams).pack}
            paddleToken={process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN}
            plans={Object.values(PLANS).map((p) => ({
              id: p.id,
              name: p.name,
              price: `${formatMinor(p.monthlyMinor[currency], currency)}/month`,
              yearly: `${formatMinor(yearlyMinor(p.id, currency), currency)}/year`,
              summary: `${p.workspaces} workspace${p.workspaces > 1 ? 's' : ''} · ${p.channels} channels · ${p.seats === null ? 'unlimited seats' : `${p.seats} seat`} · ${p.aiCredits[market]} AI credits · ${p.xCredits[market]} X credits${p.waMessages[market] ? ` · ${p.waMessages[market]} WhatsApp messages` : ''}`,
            }))}
            packs={Object.values(PACKS).map((p) => ({ id: p.id, name: p.name, price: `${formatMinor(p.priceMinor[currency], currency)}${p.recurring ? ' per month' : ' · lasts 12 months'}` }))}
          />
          <p className="mt-4 text-xs text-muted-foreground">{taxNote}</p>
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Invoices</CardTitle>
            <CardDescription>{currency === 'INR' ? 'Download your invoices as PDF.' : 'Paddle emails your invoices as merchant of record; payments are listed here.'}</CardDescription>
          </CardHeader>
          <CardContent>
            {invs.length === 0 ? (
              <p className="text-sm text-muted-foreground">No invoices yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr><th className="py-1">Number</th><th>Date</th><th>Description</th><th className="text-right">Total</th><th /></tr>
                </thead>
                <tbody>
                  {invs.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="py-2 font-mono text-xs">{i.number}</td>
                      <td>{i.issuedAt.toLocaleDateString()}</td>
                      <td className="max-w-48 truncate" title={i.description}>{i.description}</td>
                      <td className="text-right">{formatMinor(i.totalMinor, i.currency)}</td>
                      <td className="text-right">{i.provider === 'razorpay' && <a className="underline" href={`/api/billing/invoices/${i.id}`}>PDF</a>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {notes.length > 0 && (
              <ul className="mt-4 grid gap-1 text-sm">
                {notes.map((n) => <li key={n.id}>Credit note {n.number}: {formatMinor(n.amountMinor, 'INR')} ({n.reason})</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
