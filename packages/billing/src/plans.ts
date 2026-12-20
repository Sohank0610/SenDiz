/**
 * Plans and quotas (spec Part B7). Prices are monthly, before GST, in minor units
 * (paise for INR, cents for USD). Yearly = 10 x monthly. Server code reads limits from here;
 * the client never sends a plan, price or quota.
 */
export type PlanId = 'free' | 'starter' | 'pro' | 'agency';
export type Currency = 'INR' | 'USD';
export type Market = 'IN' | 'GLOBAL';
export type ApprovalLevel = 'none' | 'internal' | 'link_whatsapp' | 'everything';

export interface PlanDef {
  id: PlanId;
  name: string;
  monthlyMinor: Record<Currency, number>;
  workspaces: number;
  channels: number;
  /** null = unlimited */
  seats: number | null;
  aiCredits: Record<Market, number>;
  xCredits: Record<Market, number>;
  waMessages: Record<Market, number>;
  approvals: ApprovalLevel;
  /** Free plan only; null = unlimited */
  scheduledPostsPerMonth: number | null;
  whiteLabel: boolean;
}

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    id: 'free',
    name: 'Free',
    monthlyMinor: { INR: 0, USD: 0 },
    workspaces: 1,
    channels: 3,
    seats: 1,
    aiCredits: { IN: 30, GLOBAL: 30 },
    xCredits: { IN: 0, GLOBAL: 0 },
    waMessages: { IN: 0, GLOBAL: 0 },
    approvals: 'none',
    scheduledPostsPerMonth: 30,
    whiteLabel: false,
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    monthlyMinor: { INR: 39_900, USD: 900 },
    workspaces: 1,
    channels: 10,
    seats: null,
    aiCredits: { IN: 250, GLOBAL: 300 },
    xCredits: { IN: 30, GLOBAL: 100 },
    waMessages: { IN: 0, GLOBAL: 0 },
    approvals: 'internal',
    scheduledPostsPerMonth: null,
    whiteLabel: false,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    monthlyMinor: { INR: 99_900, USD: 1_900 },
    workspaces: 3,
    channels: 25,
    seats: null,
    aiCredits: { IN: 750, GLOBAL: 1_000 },
    xCredits: { IN: 80, GLOBAL: 160 },
    waMessages: { IN: 100, GLOBAL: 30 },
    approvals: 'link_whatsapp',
    scheduledPostsPerMonth: null,
    whiteLabel: false,
  },
  agency: {
    id: 'agency',
    name: 'Agency',
    monthlyMinor: { INR: 249_900, USD: 4_900 },
    workspaces: 15,
    channels: 100,
    seats: null,
    aiCredits: { IN: 1_600, GLOBAL: 2_500 },
    xCredits: { IN: 220, GLOBAL: 400 },
    waMessages: { IN: 300, GLOBAL: 100 },
    approvals: 'everything',
    scheduledPostsPerMonth: null,
    whiteLabel: true,
  },
};

export const PLAN_RANK: Record<PlanId, number> = { free: 0, starter: 1, pro: 2, agency: 3 };
export const EXTRA_WORKSPACE_PACK_SIZE = 5;
export const TRIAL_DAYS = 14;
export const TRIAL_PLAN: PlanId = 'pro';

export function yearlyMinor(plan: PlanId, currency: Currency): number {
  return PLANS[plan].monthlyMinor[currency] * 10;
}

export function marketForCountry(country: string): Market {
  return country.toUpperCase() === 'IN' ? 'IN' : 'GLOBAL';
}

export function currencyForCountry(country: string): Currency {
  return country.toUpperCase() === 'IN' ? 'INR' : 'USD';
}

/** Effective plan: an unexpired trial grants Pro limits. */
export function effectivePlan(plan: PlanId, trialEndsAt: Date | null, now = new Date()): PlanId {
  if (trialEndsAt && trialEndsAt > now && PLAN_RANK[plan] < PLAN_RANK[TRIAL_PLAN]) {
    return TRIAL_PLAN;
  }
  return plan;
}

export function workspaceLimit(plan: PlanId, extraWorkspacePacks = 0): number {
  return PLANS[plan].workspaces + extraWorkspacePacks * EXTRA_WORKSPACE_PACK_SIZE;
}

export function seatLimit(plan: PlanId): number | null {
  return PLANS[plan].seats;
}

/** Add-on packs (spec B7). Prices in minor units; credit packs expire 12 months after purchase. */
export type PackId = 'workspaces5' | 'ai1000' | 'x500' | 'wa500';
export interface PackDef {
  id: PackId;
  name: string;
  priceMinor: Record<Currency, number>;
  /** Monthly recurring (extra workspaces) or one-off credits. */
  recurring: boolean;
  quantity: number;
}
export const PACKS: Record<PackId, PackDef> = {
  workspaces5: { id: 'workspaces5', name: '5 extra workspaces', priceMinor: { INR: 69_900, USD: 1_200 }, recurring: true, quantity: 5 },
  ai1000: { id: 'ai1000', name: '1,000 AI credits', priceMinor: { INR: 29_900, USD: 500 }, recurring: false, quantity: 1_000 },
  x500: { id: 'x500', name: '500 X credits', priceMinor: { INR: 74_900, USD: 1_000 }, recurring: false, quantity: 500 },
  wa500: { id: 'wa500', name: '500 WhatsApp messages', priceMinor: { INR: 24_900, USD: 3_500 }, recurring: false, quantity: 500 },
};
export const PACK_VALIDITY_MONTHS = 12;

/** Warn at 80% of a quota; block (and offer a pack or upgrade) at 100%. */
export const QUOTA_WARN_RATIO = 0.8;
export type QuotaState = 'ok' | 'warn' | 'exhausted';
export function quotaState(used: number, total: number): QuotaState {
  if (total <= 0) return 'exhausted';
  if (used >= total) return 'exhausted';
  return used / total >= QUOTA_WARN_RATIO ? 'warn' : 'ok';
}

/** Money formatting from minor units. */
export function formatMinor(minor: number, currency: Currency): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, minimumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
}

// ---------------------------------------------------------------- X credits (spec B7)
export const X_CREDITS_PLAIN = 1;
export const X_CREDITS_WITH_LINK = 14;
const URL_RE = /https?:\/\/\S+/i;

/** X credits for one X post: every thread part is a separate post; a part with a URL costs 14. */
export function xCreditsFor(parts: string[]): number {
  return parts.filter((p) => p.trim()).reduce((n, p) => n + (URL_RE.test(p) ? X_CREDITS_WITH_LINK : X_CREDITS_PLAIN), 0);
}

// ---------------------------------------------------------------- AI spend ceiling (spec B6)
/** One AI credit is about $0.002 of model cost, in micro-USD. */
export const AI_CREDIT_MICROS = 2_000;
/** The most expensive single call (repurpose, 10 credits) must always fit in a day. */
const MIN_DAILY_CEILING_MICROS = 10 * AI_CREDIT_MICROS * 3;

/**
 * Daily model-spend ceiling: 3x the plan's daily average spend, where the daily average is the
 * month's credit allowance (included + purchased) spread over 30 days. A floor keeps at least
 * three repurposes possible per day on small plans.
 */
export function dailyAiCeilingMicros(monthlyCredits: number): number {
  return Math.max(Math.round(((monthlyCredits * AI_CREDIT_MICROS) / 30) * 3), MIN_DAILY_CEILING_MICROS);
}
