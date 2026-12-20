import { PACKS, PLANS, type PlanId } from '@sendiz/billing';
import type { PricingPlan } from '@/components/marketing/pricing-table';

const n = (v: number) => new Intl.NumberFormat('en-IN').format(v);

/** Plan cards built from the server's plan table (spec B7), never hard-coded prices. */
export function pricingPlans(): PricingPlan[] {
  const order: PlanId[] = ['free', 'starter', 'pro', 'agency'];
  return order.map((id) => {
    const p = PLANS[id];
    const bullets = [
      `${p.workspaces} brand${p.workspaces > 1 ? 's' : ''} (workspace${p.workspaces > 1 ? 's' : ''})`,
      `${p.channels} channels`,
      p.seats === null ? 'Unlimited teammates' : `${p.seats} user`,
      `${n(p.aiCredits.IN)} AI credits a month`,
      ...(p.scheduledPostsPerMonth ? [`${p.scheduledPostsPerMonth} scheduled posts a month`] : ['Unlimited scheduled posts']),
      p.approvals === 'none' ? 'No approvals' : p.approvals === 'internal' ? 'Team approvals' : 'Client approval by link and WhatsApp',
      ...(p.waMessages.IN ? [`${n(p.waMessages.IN)} WhatsApp messages a month`] : []),
      ...(p.whiteLabel ? ['White-label client portal and reports'] : []),
    ];
    return { id, name: p.name, monthly: { INR: p.monthlyMinor.INR, USD: p.monthlyMinor.USD }, bullets, highlight: id === 'agency' };
  });
}

export function gstNote(): string {
  return process.env.SELLER_GSTIN ? 'Prices are before 18% GST. You get a GST invoice for every payment.' : 'No GST is added. You get an invoice for every payment.';
}

export const packUsdCents = PACKS.workspaces5.priceMinor.USD;
