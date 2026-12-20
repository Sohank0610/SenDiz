import { PACKS, PLANS } from '@sendiz/billing';
import type { Metadata } from 'next';
import { JsonLd } from '@/components/marketing/json-ld';
import { PricingTable } from '@/components/marketing/pricing-table';
import { SavingsCalculator } from '@/components/marketing/savings-calculator';
import { faq } from '@/content/marketing';
import { gstNote, packUsdCents, pricingPlans } from '@/lib/pricing-data';
import { faqJsonLd, softwareJsonLd } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Pricing',
  description: 'One flat price per brand with unlimited teammates. Pay in rupees with UPI or in US dollars. Free plan and a 14-day Pro trial, no card needed.',
  alternates: { canonical: '/pricing' },
  robots: { index: true, follow: true },
};

const inr = (m: number) => `₹${new Intl.NumberFormat('en-IN').format(m / 100)}`;
const usd = (m: number) => `$${(m / 100).toFixed(0)}`;

export default function PricingPage() {
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-20 px-5 pb-24 pt-32 sm:px-8">
      <JsonLd data={[softwareJsonLd(), faqJsonLd(faq(!!process.env.SELLER_GSTIN))]} />
      <header className="mx-auto flex max-w-3xl flex-col items-center gap-5 text-center">
        <h1 className="font-display-tight text-gradient-hero text-[clamp(1.5rem,5vw,4rem)] leading-none">Pricing</h1>
        <p className="text-lg font-light text-foreground/80">Pay per brand, never per person. Every paid plan includes unlimited teammates. Yearly billing gives you 2 months free.</p>
      </header>
      <PricingTable plans={pricingPlans()} defaultCurrency="INR" gstNote={gstNote()} />
      <section aria-labelledby="packs" className="flex flex-col gap-6">
        <h2 id="packs" className="text-xl">Add-on packs</h2>
        <div className="glass overflow-x-auto rounded-lg">
          <table className="w-full min-w-[32rem] text-sm">
            <thead><tr className="text-left text-muted-foreground"><th className="p-4 font-normal">Pack</th><th className="p-4 font-normal">INR</th><th className="p-4 font-normal">USD</th><th className="p-4 font-normal">Billing</th></tr></thead>
            <tbody className="divide-y divide-white/10">
              {Object.values(PACKS).map((p) => (
                <tr key={p.id}><td className="p-4">{p.name}</td><td className="p-4">{inr(p.priceMinor.INR)}</td><td className="p-4">{usd(p.priceMinor.USD)}</td><td className="p-4 text-muted-foreground">{p.recurring ? 'Monthly' : 'One-off, valid 12 months'}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby="calc" className="flex flex-col gap-6">
        <h2 id="calc" className="text-xl">See what you’d save</h2>
        <SavingsCalculator sendizMonthly={{ pro: PLANS.pro.monthlyMinor.USD, agency: PLANS.agency.monthlyMinor.USD }} packUsdCents={packUsdCents} agencyWorkspaces={PLANS.agency.workspaces} />
      </section>
    </div>
  );
}
