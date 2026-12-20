import { PLANS } from '@sendiz/billing';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { COMPETITORS } from '@/content/marketing';

export const dynamicParams = false;
export function generateStaticParams() {
  return COMPETITORS.map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const c = COMPETITORS.find((x) => x.slug === slug);
  if (!c) return {};
  return {
    title: `SenDiz vs ${c.name}`,
    description: `How SenDiz compares with ${c.name}: pricing model, client approvals, WhatsApp, Indian languages and INR billing.`,
    alternates: { canonical: `/vs/${c.slug}` },
    robots: { index: true, follow: true },
  };
}

const yes = <span className="text-emerald">Yes</span>;
const no = <span className="text-foreground/45">No</span>;

export default async function VsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const c = COMPETITORS.find((x) => x.slug === slug);
  if (!c) notFound();
  const rows: [string, React.ReactNode, React.ReactNode][] = [
    ['How you pay', 'Flat price per brand, unlimited teammates', c.pricingModel],
    ['Price', `From ₹${PLANS.starter.monthlyMinor.INR / 100} or $${PLANS.starter.monthlyMinor.USD / 100} a month; free plan available`, c.price ? <>{c.price.text} <span className="text-xs text-muted-foreground">(checked {c.price.checked} on <a className="underline" href={c.price.source} rel="noopener noreferrer" target="_blank">their pricing page</a>)</span></> : <span className="text-muted-foreground">See {c.name}’s pricing page for current prices</span>],
    ['Client approvals', 'By link or WhatsApp on Pro and Agency, no client login', c.approvals],
    ['Approve on WhatsApp', yes, c.whatsapp ? yes : no],
    ['AI in Indian languages', '9 languages, native scripts', c.indianLanguages ? yes : no],
    ['Pay in INR with UPI', yes, c.inrBilling ? yes : no],
    ['Best for', 'Agencies and freelancers managing several client brands', c.focus],
  ];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-12 px-5 pb-24 pt-32 sm:px-8">
      <header className="flex flex-col gap-5">
        <h1 className="font-display-tight text-[clamp(1.35rem,4.6vw,3.6rem)] leading-none">SenDiz vs {c.name}</h1>
        <p className="max-w-2xl text-lg font-light text-foreground/80">
          {c.name} is a solid choice for {c.focus.toLowerCase()}. SenDiz is built for agencies that need client sign-off on WhatsApp, captions in Indian languages and one flat price as they add brands.
        </p>
      </header>
      <div className="glass overflow-x-auto rounded-lg">
        <table className="w-full min-w-[36rem] text-sm">
          <caption className="sr-only">Feature comparison between SenDiz and {c.name}</caption>
          <thead><tr className="text-left"><th className="w-1/4 p-4 font-normal text-muted-foreground"><span className="sr-only">Feature</span></th><th className="p-4 text-primary">SenDiz</th><th className="p-4">{c.name}</th></tr></thead>
          <tbody className="divide-y divide-white/10">
            {rows.map(([label, a, b]) => (
              <tr key={label}><th scope="row" className="p-4 text-left font-normal text-muted-foreground">{label}</th><td className="p-4">{a}</td><td className="p-4">{b}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">Comparison based on public information. Features and prices change; check {c.name}’s website for their latest plans. {c.name} is a trademark of its owner.</p>
      <div className="flex flex-wrap gap-4">
        <Link href="/signup" className="rounded-md bg-primary px-8 py-4 text-[12px] font-semibold uppercase tracking-[0.3em] text-primary-foreground">Start free, no card needed</Link>
        <Link href="/pricing" className="btn-conic rounded-md px-6 py-4 text-[12px] font-semibold uppercase tracking-[0.2em]">See pricing</Link>
      </div>
    </div>
  );
}
