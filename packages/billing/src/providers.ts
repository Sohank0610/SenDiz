/**
 * Payment providers (server-only). Razorpay for INR, Paddle (merchant of record) for USD.
 * Both sit behind one interface so another provider (e.g. Dodo Payments) can replace Paddle.
 * Built from the providers' public API and webhook documentation.
 *
 * Webhook signatures:
 *  - Razorpay: `X-Razorpay-Signature` = hex HMAC-SHA256(raw body, webhook secret).
 *  - Paddle:   `Paddle-Signature: ts=<unix>;h1=<hex>` where h1 = HMAC-SHA256(`${ts}:${raw body}`, secret).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PlanId } from './plans';

export type ProviderId = 'razorpay' | 'paddle';
export type Interval = 'month' | 'year';

/** What we attach to every checkout; echoed back by the provider on webhooks. */
export interface CheckoutNotes {
  orgId: string;
  kind: 'plan' | 'pack' | 'upgrade' | 'workspaces5';
  plan?: PlanId;
  interval?: Interval;
  pack?: string;
}

export type NormalizedType =
  | 'subscription.activated'
  | 'subscription.charged'
  | 'subscription.updated'
  | 'subscription.past_due'
  | 'subscription.halted'
  | 'subscription.cancelled'
  | 'payment.captured'
  | 'payment.failed'
  | 'ignored';

export interface NormalizedEvent {
  provider: ProviderId;
  eventId: string;
  rawType: string;
  type: NormalizedType;
  notes: Partial<CheckoutNotes>;
  subscriptionId: string | null;
  /** The id our checkout was created under (checkout_intents.external_id). */
  checkoutRef: string | null;
  customerId: string | null;
  paymentId: string | null;
  /** Amount the customer paid (minor units, tax included), and before tax when known. */
  amountMinor: number | null;
  subtotalMinor: number | null;
  currency: string | null;
  periodStart: Date | null;
  periodEnd: Date | null;
  /** Card / billing country when the provider reports it. */
  country: string | null;
  international: boolean | null;
  failureReason: string | null;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

const unix = (n: unknown) => (typeof n === 'number' && n > 0 ? new Date(n * 1000) : null);
const iso = (s: unknown) => (typeof s === 'string' && s ? new Date(s) : null);

function pickNotes(n: unknown): Partial<CheckoutNotes> {
  if (!n || typeof n !== 'object') return {};
  const o = n as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : undefined);
  return { orgId: str('orgId') ?? str('org_id'), kind: str('kind') as CheckoutNotes['kind'], plan: str('plan') as PlanId, interval: str('interval') as Interval, pack: str('pack') };
}

type FetchLike = typeof fetch;

// ------------------------------------------------------------------------- Razorpay
export class Razorpay {
  readonly id = 'razorpay' as const;
  constructor(
    private keyId: string,
    private keySecret: string,
    private webhookSecret: string,
    private fetchImpl: FetchLike = fetch,
    private base = 'https://api.razorpay.com/v1',
  ) {}

  static fromEnv(fetchImpl?: FetchLike): Razorpay | null {
    const e = process.env;
    if (!e.RAZORPAY_KEY_ID || !e.RAZORPAY_KEY_SECRET || !e.RAZORPAY_WEBHOOK_SECRET) return null;
    return new Razorpay(e.RAZORPAY_KEY_ID, e.RAZORPAY_KEY_SECRET, e.RAZORPAY_WEBHOOK_SECRET, fetchImpl);
  }

  get publicKeyId() {
    return this.keyId;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: { authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString('base64')}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } } & T;
    if (!res.ok) throw new ProviderError(`Razorpay ${method} ${path} failed: ${json.error?.description ?? res.status}`, res.status);
    return json;
  }

  /** A Razorpay plan for one price (plans are immutable, so the amount is part of the key). */
  createPlan(opts: { interval: Interval; amountMinor: number; name: string }) {
    return this.call<{ id: string }>('POST', '/plans', { period: opts.interval === 'month' ? 'monthly' : 'yearly', interval: 1, item: { name: opts.name, amount: opts.amountMinor, currency: 'INR' } });
  }

  createSubscription(opts: { planId: string; interval: Interval; notes: CheckoutNotes }) {
    return this.call<{ id: string; short_url?: string }>('POST', '/subscriptions', {
      plan_id: opts.planId,
      total_count: opts.interval === 'month' ? 120 : 10,
      customer_notify: 1,
      notes: opts.notes,
    });
  }

  changePlan(subscriptionId: string, planId: string, when: 'now' | 'cycle_end') {
    return this.call<{ id: string }>('PATCH', `/subscriptions/${subscriptionId}`, { plan_id: planId, schedule_change_at: when });
  }

  cancel(subscriptionId: string, atPeriodEnd: boolean) {
    return this.call<{ id: string }>('POST', `/subscriptions/${subscriptionId}/cancel`, { cancel_at_cycle_end: atPeriodEnd ? 1 : 0 });
  }

  createOrder(opts: { amountMinor: number; receipt: string; notes: CheckoutNotes }) {
    return this.call<{ id: string; amount: number }>('POST', '/orders', { amount: opts.amountMinor, currency: 'INR', receipt: opts.receipt.slice(0, 40), notes: opts.notes });
  }

  refund(paymentId: string, amountMinor: number) {
    return this.call<{ id: string }>('POST', `/payments/${paymentId}/refund`, { amount: amountMinor });
  }

  verifyWebhook(raw: string, headers: Headers): boolean {
    const sig = headers.get('x-razorpay-signature') ?? '';
    const want = createHmac('sha256', this.webhookSecret).update(raw).digest('hex');
    return /^[0-9a-f]+$/i.test(sig) && safeEqualHex(sig, want);
  }

  parseWebhook(raw: string, headers: Headers): NormalizedEvent {
    const body = JSON.parse(raw) as { event: string; created_at?: number; payload?: Record<string, { entity?: Record<string, unknown> }> };
    const sub = body.payload?.subscription?.entity ?? null;
    const pay = body.payload?.payment?.entity ?? null;
    const map: Record<string, NormalizedType> = {
      'subscription.activated': 'subscription.activated',
      'subscription.charged': 'subscription.charged',
      'subscription.pending': 'subscription.past_due',
      'subscription.halted': 'subscription.halted',
      'subscription.cancelled': 'subscription.cancelled',
      'subscription.updated': 'subscription.updated',
      'payment.captured': 'payment.captured',
      'payment.failed': 'payment.failed',
    };
    let type = map[body.event] ?? 'ignored';
    // Subscription renewals also emit payment.captured; subscription.charged handles those.
    if (type === 'payment.captured' && pay?.invoice_id) type = 'ignored';
    const card = (pay?.card ?? null) as { country?: string } | null;
    return {
      provider: 'razorpay',
      eventId: headers.get('x-razorpay-event-id') ?? `${body.event}:${(pay?.id ?? sub?.id ?? '') as string}:${body.created_at ?? ''}`,
      rawType: body.event,
      type,
      notes: pickNotes(sub?.notes ?? pay?.notes),
      subscriptionId: (sub?.id as string) ?? null,
      checkoutRef: ((sub?.id ?? pay?.order_id) as string) ?? null,
      customerId: ((sub?.customer_id ?? pay?.customer_id) as string) ?? null,
      paymentId: (pay?.id as string) ?? null,
      amountMinor: typeof pay?.amount === 'number' ? pay.amount : null,
      subtotalMinor: null,
      currency: (pay?.currency as string) ?? null,
      periodStart: unix(sub?.current_start),
      periodEnd: unix(sub?.current_end),
      country: card?.country ?? null,
      international: typeof pay?.international === 'boolean' ? pay.international : null,
      failureReason: (pay?.error_description as string) ?? null,
    };
  }
}

// ------------------------------------------------------------------------- Paddle
export class Paddle {
  readonly id = 'paddle' as const;
  constructor(
    private apiKey: string,
    private webhookSecret: string,
    private sandbox: boolean,
    private productId: string | null,
    private fetchImpl: FetchLike = fetch,
  ) {}

  static fromEnv(fetchImpl?: FetchLike): Paddle | null {
    const e = process.env;
    if (!e.PADDLE_API_KEY || !e.PADDLE_WEBHOOK_SECRET) return null;
    return new Paddle(e.PADDLE_API_KEY, e.PADDLE_WEBHOOK_SECRET, e.PADDLE_ENV !== 'production', e.PADDLE_PRODUCT_ID || null, fetchImpl);
  }

  get environment() {
    return this.sandbox ? 'sandbox' : 'production';
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const base = this.sandbox ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
    const res = await this.fetchImpl(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { detail?: string } } & T;
    if (!res.ok) throw new ProviderError(`Paddle ${method} ${path} failed: ${json.error?.detail ?? res.status}`, res.status);
    return json;
  }

  /** A price defined by SenDiz (amounts come from PLANS/PACKS on our server, never the client). */
  private price(opts: { name: string; amountMinor: number; interval: Interval | null }) {
    return {
      description: opts.name,
      name: opts.name,
      ...(this.productId ? { product_id: this.productId } : { product: { name: 'SenDiz', tax_category: 'saas' } }),
      unit_price: { amount: String(opts.amountMinor), currency_code: 'USD' },
      billing_cycle: opts.interval ? { interval: opts.interval, frequency: 1 } : null,
      tax_mode: 'account_setting',
    };
  }

  /** A transaction to open in Paddle.js checkout (subscription when interval is set). */
  createTransaction(opts: { name: string; amountMinor: number; interval: Interval | null; notes: CheckoutNotes; email?: string }) {
    return this.call<{ data: { id: string } }>('POST', '/transactions', {
      items: [{ quantity: 1, price: this.price(opts) }],
      custom_data: opts.notes,
      collection_mode: 'automatic',
    });
  }

  changePlan(subscriptionId: string, opts: { name: string; amountMinor: number; interval: Interval; notes: CheckoutNotes; prorate: boolean }) {
    return this.call<{ data: { id: string } }>('PATCH', `/subscriptions/${subscriptionId}`, {
      items: [{ quantity: 1, price: this.price(opts) }],
      custom_data: opts.notes,
      proration_billing_mode: opts.prorate ? 'prorated_immediately' : 'full_next_billing_period',
    });
  }

  cancel(subscriptionId: string, atPeriodEnd: boolean) {
    return this.call<{ data: { id: string } }>('POST', `/subscriptions/${subscriptionId}/cancel`, { effective_from: atPeriodEnd ? 'next_billing_period' : 'immediately' });
  }

  verifyWebhook(raw: string, headers: Headers, now = Date.now()): boolean {
    const header = headers.get('paddle-signature') ?? '';
    const parts = Object.fromEntries(header.split(';').map((p) => p.split('=') as [string, string]));
    const ts = Number(parts.ts);
    if (!parts.h1 || !Number.isFinite(ts)) return false;
    if (Math.abs(now / 1000 - ts) > 300) return false; // replay window: 5 minutes
    const want = createHmac('sha256', this.webhookSecret).update(`${parts.ts}:${raw}`).digest('hex');
    return safeEqualHex(parts.h1, want);
  }

  parseWebhook(raw: string): NormalizedEvent {
    const body = JSON.parse(raw) as { event_id: string; event_type: string; data: Record<string, unknown> };
    const d = body.data ?? {};
    const map: Record<string, NormalizedType> = {
      'subscription.created': 'subscription.activated',
      'subscription.updated': 'subscription.updated',
      'subscription.canceled': 'subscription.cancelled',
      'subscription.past_due': 'subscription.past_due',
      'transaction.completed': 'payment.captured',
      'transaction.payment_failed': 'payment.failed',
    };
    let type = map[body.event_type] ?? 'ignored';
    const isTxn = body.event_type.startsWith('transaction.');
    const totals = ((d.details as { totals?: Record<string, string> } | undefined)?.totals ?? null) as Record<string, string> | null;
    const period = (d.current_billing_period ?? d.billing_period ?? null) as { starts_at?: string; ends_at?: string } | null;
    // A subscription renewal arrives as a completed transaction tied to a subscription.
    if (type === 'payment.captured' && d.subscription_id && d.origin === 'subscription_recurring') type = 'subscription.charged';
    if (type === 'subscription.updated' && d.status === 'past_due') type = 'subscription.past_due';
    const address = (d.address ?? null) as { country_code?: string } | null;
    return {
      provider: 'paddle',
      eventId: body.event_id,
      rawType: body.event_type,
      type,
      notes: pickNotes(d.custom_data),
      subscriptionId: ((isTxn ? d.subscription_id : d.id) as string) ?? null,
      checkoutRef: ((isTxn ? d.id : d.transaction_id) as string) ?? null,
      customerId: (d.customer_id as string) ?? null,
      paymentId: isTxn ? ((d.id as string) ?? null) : null,
      amountMinor: totals?.total ? Number(totals.total) : null,
      subtotalMinor: totals?.subtotal ? Number(totals.subtotal) : null,
      currency: (d.currency_code as string) ?? totals?.currency_code ?? null,
      periodStart: iso(period?.starts_at),
      periodEnd: iso(period?.ends_at),
      country: address?.country_code ?? null,
      international: null,
      failureReason: null,
    };
  }
}

/** Sign helpers used by tests and local webhook simulation. */
export function signRazorpay(raw: string, secret: string): string {
  return createHmac('sha256', secret).update(raw).digest('hex');
}
export function signPaddle(raw: string, secret: string, ts = Math.floor(Date.now() / 1000)): string {
  return `ts=${ts};h1=${createHmac('sha256', secret).update(`${ts}:${raw}`).digest('hex')}`;
}
