import { PLANS } from '@sendiz/billing';
import type { Metadata } from 'next';
import Link from 'next/link';
import { JsonLd } from '@/components/marketing/json-ld';
import { PricingTable } from '@/components/marketing/pricing-table';
import { Reveal } from '@/components/marketing/reveal';
import { SavingsCalculator } from '@/components/marketing/savings-calculator';
import { faq, FEATURES, HERO, PLATFORMS, PROBLEMS, STEPS, TESTIMONIALS } from '@/content/marketing';
import { gstNote, packUsdCents, pricingPlans } from '@/lib/pricing-data';
import { softwareJsonLd, faqJsonLd } from '@/lib/seo';

export const metadata: Metadata = {
  title: { absolute: 'SenDiz: schedule everywhere, get client approval on WhatsApp' },
  description: HERO.subhead,
  alternates: { canonical: '/' },
  robots: { index: true, follow: true },
  openGraph: { title: 'SenDiz', description: HERO.subhead, images: ['/brand/sendiz-logo-dark.png'] },
};

export default function Home() {
  const questions = faq(!!process.env.SELLER_GSTIN);
  return (
    <>
      <JsonLd data={[softwareJsonLd(), faqJsonLd(questions)]} />

      {/* Hero: cinematic, full height, one orchestrated line reveal. */}
      <section className="relative flex min-h-dvh items-center overflow-hidden pt-16">
        <div aria-hidden className="blob -left-32 top-24 size-[34rem] bg-cyan" />
        <div aria-hidden className="blob -right-40 bottom-0 size-[38rem] bg-neon" />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-void via-transparent to-void" />
        <div className="relative mx-auto flex max-w-7xl flex-col items-center gap-8 px-5 text-center sm:px-8">
          <p className="glass inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan">
            <span aria-hidden className="pulse-dot size-1.5 rounded-full bg-cyan" />
            {HERO.badge}
          </p>
          <h1 className="font-display-tight text-gradient-hero text-[clamp(1.45rem,7vw,6.6rem)] leading-[0.98]">
            {HERO.title.map((line) => (
              <span key={line} className="line-mask"><span>{line}</span></span>
            ))}
          </h1>
          <p className="max-w-2xl text-lg font-light leading-relaxed text-foreground/80 sm:text-xl">{HERO.subhead}</p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link href="/signup" className="rounded-md bg-primary px-6 py-4 text-[12px] font-semibold uppercase tracking-[0.16em] text-primary-foreground transition-shadow hover:shadow-[0_0_32px_rgb(0_242_255/0.5)] sm:px-8 sm:tracking-[0.3em]">
              {HERO.cta}
            </Link>
            <Link href="/pricing" className="btn-conic rounded-md px-6 py-4 text-[12px] font-semibold uppercase tracking-[0.2em]">See pricing</Link>
          </div>
        </div>
      </section>

      {/* Platforms */}
      <section aria-labelledby="platforms" className="border-y border-white/5 py-10">
        <h2 id="platforms" className="sr-only">Platforms</h2>
        <ul className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-8 gap-y-3 px-5 text-sm sm:px-8">
          {PLATFORMS.map((p) => (
            <li key={p.name} className={p.live ? 'text-foreground' : 'text-foreground/60'}>
              {p.name}{!p.live && <span className="sr-only"> (rolling out)</span>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-center text-xs text-muted-foreground">Dimmed platforms are rolling out as each platform finishes its app review.</p>
      </section>

      {/* Problem */}
      <Section id="problem" title="Social tools weren’t built for agencies in India">
        <ul className="grid gap-px overflow-hidden rounded-lg border border-white/10 bg-white/10 md:grid-cols-2 lg:grid-cols-5">
          {PROBLEMS.map((p) => (
            <li key={p.title} className="flex flex-col gap-2 bg-void p-6">
              <h3 className="font-sans text-base font-semibold normal-case tracking-normal">{p.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{p.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      {/* How it works: a real three-step sequence */}
      <Section id="how" title="How it works">
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="glass relative flex flex-col gap-3 rounded-lg p-6">
              <span className="font-display-tight text-4xl text-cyan/70">{String(i + 1).padStart(2, '0')}</span>
              <h3 className="text-base">{s.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </li>
          ))}
        </ol>
      </Section>

      {/* Features */}
      <Section id="features" title="Everything an agency needs, nothing per seat">
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <li key={f.title} className={`glass flex flex-col gap-3 rounded-lg p-6 transition-[transform,border-color] duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] hover:-translate-y-[5px] ${['hover:border-cyan/60', 'hover:border-neon/60', 'hover:border-emerald/60'][i % 3]}`}>
              <h3 className="text-sm leading-snug">{f.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">{f.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      {/* Savings calculator */}
      <Section id="savings" title="See what you’d save">
        <SavingsCalculator sendizMonthly={{ pro: PLANS.pro.monthlyMinor.USD, agency: PLANS.agency.monthlyMinor.USD }} packUsdCents={packUsdCents} agencyWorkspaces={PLANS.agency.workspaces} />
      </Section>

      {/* Pricing */}
      <Section id="pricing" title="One flat price per brand">
        <PricingTable plans={pricingPlans()} defaultCurrency="INR" gstNote={gstNote()} />
      </Section>

      {TESTIMONIALS.length > 0 && (
        <Section id="testimonials" title="What customers say">
          <ul className="grid gap-4 md:grid-cols-2">
            {TESTIMONIALS.map((t, i) => (
              <li key={t.name} className={`glass rounded-lg border-l-2 p-6 ${i % 2 ? 'border-l-neon' : 'border-l-cyan'}`}>
                <blockquote className="text-lg italic leading-relaxed">“{t.quote}”</blockquote>
                <p className="mt-4 text-sm text-muted-foreground">{t.name}, {t.role}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* FAQ */}
      <Section id="faq" title="Questions">
        <div className="mx-auto flex max-w-3xl flex-col divide-y divide-white/10 border-y border-white/10">
          {questions.map((f) => (
            <details key={f.q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-semibold">
                {f.q}
                <span aria-hidden className="text-primary transition-transform duration-300 group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 max-w-prose text-sm leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* Typographic CTA */}
      <section className="relative overflow-hidden px-5 py-32 text-center sm:px-8">
        <div aria-hidden className="blob left-1/2 top-1/2 size-[30rem] -translate-x-1/2 -translate-y-1/2 bg-neon" />
        <Reveal className="relative mx-auto flex max-w-5xl flex-col items-center gap-10">
          <h2 className="font-display-tight text-[clamp(1.4rem,6vw,5.5rem)] leading-[0.98]">Plan it. Schedule it. SenDiz it.</h2>
          <Link href="/signup" className="rounded-md bg-primary px-6 py-5 text-[12px] font-semibold uppercase tracking-[0.16em] sm:px-10 sm:tracking-[0.3em] text-primary-foreground transition-shadow hover:shadow-[0_0_40px_rgb(0_242_255/0.5)]">
            {HERO.cta}
          </Link>
        </Reveal>
      </section>
    </>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mx-auto max-w-7xl scroll-mt-24 px-5 py-24 sm:px-8">
      <Reveal className="mb-10 flex flex-col gap-3">
        <h2 id={`${id}-title`} className="max-w-3xl text-[clamp(1.5rem,3.2vw,2.6rem)] leading-tight">{title}</h2>
      </Reveal>
      {children}
    </section>
  );
}
