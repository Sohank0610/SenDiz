'use client';
import Link from 'next/link';
import { useState } from 'react';

export interface PricingPlan {
  id: string;
  name: string;
  monthly: { INR: number; USD: number }; // minor units
  bullets: string[];
  highlight?: boolean;
}

const fmt = (minor: number, c: 'INR' | 'USD') =>
  minor === 0 ? (c === 'INR' ? '₹0' : '$0') : c === 'INR' ? `₹${new Intl.NumberFormat('en-IN').format(minor / 100)}` : `$${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`;

/** Prices come from the server's plan table; this only switches what is shown. */
export function PricingTable({ plans, defaultCurrency, gstNote }: { plans: PricingPlan[]; defaultCurrency: 'INR' | 'USD'; gstNote: string }) {
  const [currency, setCurrency] = useState<'INR' | 'USD'>(defaultCurrency);
  const [yearly, setYearly] = useState(false);
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-center gap-3">
        <div role="radiogroup" aria-label="Currency" className="glass inline-flex rounded-md p-1">
          {(['INR', 'USD'] as const).map((c) => (
            <button key={c} role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)} className={`rounded px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] transition-colors ${currency === c ? 'bg-primary text-primary-foreground' : 'text-foreground/70 hover:text-primary'}`}>
              {c === 'INR' ? '₹ INR' : '$ USD'}
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Billing period" className="glass inline-flex rounded-md p-1">
          {[false, true].map((y) => (
            <button key={String(y)} role="radio" aria-checked={yearly === y} onClick={() => setYearly(y)} className={`rounded px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] transition-colors ${yearly === y ? 'bg-primary text-primary-foreground' : 'text-foreground/70 hover:text-primary'}`}>
              {y ? 'Yearly · 2 months free' : 'Monthly'}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((p) => {
          const price = p.monthly[currency] * (yearly ? 10 : 1);
          return (
            <div key={p.id} className={`glass relative flex flex-col gap-5 rounded-lg p-6 ${p.highlight ? 'border-primary/60 shadow-[0_0_40px_rgb(0_242_255/0.12)]' : ''}`}>
              {p.highlight && <span className="absolute -top-3 left-6 rounded-full bg-primary px-3 py-0.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-primary-foreground">Most agencies pick this</span>}
              <h3 className="text-sm">{p.name}</h3>
              <p>
                <span className="font-display-tight text-3xl">{fmt(price, currency)}</span>
                <span className="text-sm text-muted-foreground"> / {yearly ? 'year' : 'month'}</span>
              </p>
              <ul className="flex flex-1 flex-col gap-2 text-sm text-foreground/85">
                {p.bullets.map((b) => <li key={b} className="flex gap-2"><span aria-hidden className="text-primary">+</span>{b}</li>)}
              </ul>
              <Link href={`/signup?plan=${p.id}`} className={`rounded-md px-4 py-2.5 text-center text-[11px] font-semibold uppercase tracking-[0.18em] transition-shadow ${p.highlight ? 'bg-primary text-primary-foreground hover:shadow-[0_0_24px_rgb(0_242_255/0.45)]' : 'btn-conic'}`}>
                {p.id === 'free' ? 'Start free' : 'Start 14-day trial'}
              </Link>
            </div>
          );
        })}
      </div>
      <p className="flex flex-wrap items-center justify-center gap-3 text-center text-sm text-muted-foreground">
        {currency === 'INR' ? (
          <>
            <span>{gstNote}</span>
            <span className="rounded-full border border-emerald/40 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald">UPI accepted</span>
          </>
        ) : (
          <span>Billed in US dollars. Taxes are handled at checkout for your country.</span>
        )}
      </p>
    </div>
  );
}
