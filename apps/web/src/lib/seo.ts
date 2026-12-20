import { PLANS, type PlanId } from '@sendiz/billing';

export function siteUrl(): string {
  return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

/** schema.org SoftwareApplication with INR and USD offers for every plan (spec Phase 5 step 7). */
export function softwareJsonLd() {
  const plans: PlanId[] = ['free', 'starter', 'pro', 'agency'];
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'SenDiz',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    url: siteUrl(),
    description: 'Social media scheduler with client approvals on WhatsApp, AI in 9 languages and one flat price per brand.',
    offers: plans.flatMap((id) =>
      (['INR', 'USD'] as const).map((currency) => ({
        '@type': 'Offer',
        name: `${PLANS[id].name} (monthly)`,
        price: (PLANS[id].monthlyMinor[currency] / 100).toFixed(2),
        priceCurrency: currency,
        url: `${siteUrl()}/pricing`,
      })),
    ),
  };
}

export function faqJsonLd(items: { q: string; a: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}
