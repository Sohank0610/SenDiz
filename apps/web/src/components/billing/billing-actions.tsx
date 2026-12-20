'use client';
import { Alert, Button, cn } from '@sendiz/ui';
import { Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CheckoutPayload } from '@/lib/billing-service';
import { cancelSubscriptionAction, changePlanAction, startCheckoutAction } from '@/server/billing';

type RazorpayCtor = new (opts: Record<string, unknown>) => { open(): void; on(ev: string, cb: (r: { error?: { description?: string } }) => void): void };
type PaddleGlobal = { Environment: { set(env: string): void }; Initialize(o: { token: string }): void; Checkout: { open(o: { transactionId: string }): void } };
declare global {
  interface Window {
    Razorpay?: RazorpayCtor;
    Paddle?: PaddleGlobal;
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('The payment window could not load. Check your connection or ad blocker.'));
    document.head.appendChild(s);
  });
}

let paddleReady = false;

/** Open the provider's checkout. Entitlements change only when its webhook arrives. */
async function openCheckout(c: CheckoutPayload, paddleToken: string | undefined, orgName: string, onPaid: () => void, onError: (m: string) => void) {
  if (c.provider === 'razorpay') {
    await loadScript('https://checkout.razorpay.com/v1/checkout.js');
    const rzp = new window.Razorpay!({
      key: c.keyId,
      ...(c.subscriptionId ? { subscription_id: c.subscriptionId } : { order_id: c.orderId, amount: c.amountMinor, currency: 'INR' }),
      name: 'SenDiz',
      description: c.description,
      prefill: { name: orgName },
      theme: { color: '#4f46e5' },
      handler: () => onPaid(),
    });
    rzp.on('payment.failed', (r) => onError(r.error?.description ?? 'The payment failed.'));
    rzp.open();
    return;
  }
  if (!paddleToken) throw new Error('USD checkout is not set up yet (NEXT_PUBLIC_PADDLE_CLIENT_TOKEN missing).');
  await loadScript('https://cdn.paddle.com/paddle/v2/paddle.js');
  if (!paddleReady) {
    if (c.environment === 'sandbox') window.Paddle!.Environment.set('sandbox');
    window.Paddle!.Initialize({ token: paddleToken });
    paddleReady = true;
  }
  window.Paddle!.Checkout.open({ transactionId: c.transactionId });
}

export interface PlanCard {
  id: 'free' | 'starter' | 'pro' | 'agency';
  name: string;
  price: string;
  yearly: string;
  summary: string;
}

export function BillingActions({
  orgId,
  orgName,
  canManage,
  currentPlan,
  hasSubscription,
  scheduledPlan,
  cancelAtPeriodEnd,
  plans,
  packs,
  highlightPack,
  paddleToken,
}: {
  orgId: string;
  orgName: string;
  canManage: boolean;
  currentPlan: PlanCard['id'];
  hasSubscription: boolean;
  scheduledPlan: string | null;
  cancelAtPeriodEnd: boolean;
  plans: PlanCard[];
  packs: Array<{ id: string; name: string; price: string }>;
  highlightPack?: string;
  paddleToken?: string;
}) {
  const router = useRouter();
  const [interval, setInterval] = useState<'month' | 'year'>('month');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  const paid = () => {
    setMsg({ tone: 'success', text: 'Payment received. Your plan and credits update as soon as the payment provider confirms, usually within a minute.' });
    setTimeout(() => router.refresh(), 8000);
  };
  const fail = (text: string) => setMsg({ tone: 'error', text });

  const act = (key: string, fn: () => Promise<void>) => {
    setMsg(null);
    setBusy(key);
    start(async () => {
      try {
        await fn();
      } catch (e) {
        fail((e as Error).message);
      } finally {
        setBusy(null);
      }
    });
  };

  const choosePlan = (plan: PlanCard['id']) =>
    act(`plan-${plan}`, async () => {
      if (hasSubscription) {
        if (plan === 'free' && !window.confirm('Cancel at the end of this billing period and move to Free?')) return;
        const r = await changePlanAction({ orgId, plan });
        if (!r.ok) return fail(r.error);
        if (r.data.checkout) await openCheckout(r.data.checkout, paddleToken, orgName, paid, fail);
        setMsg({ tone: 'info', text: r.data.message });
        return;
      }
      const r = await startCheckoutAction({ orgId, plan, interval });
      if (!r.ok) return fail(r.error);
      await openCheckout(r.data, paddleToken, orgName, paid, fail);
    });

  const buyPack = (pack: string) =>
    act(`pack-${pack}`, async () => {
      const r = await startCheckoutAction({ orgId, pack });
      if (!r.ok) return fail(r.error);
      await openCheckout(r.data, paddleToken, orgName, paid, fail);
    });

  return (
    <div className="grid gap-6">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {!canManage && <Alert tone="info">Only owners and admins can change the plan or buy packs.</Alert>}
      {scheduledPlan && <Alert tone="info">Your plan changes to {plans.find((p) => p.id === scheduledPlan)?.name ?? scheduledPlan} at the end of this billing period.</Alert>}
      {cancelAtPeriodEnd && <Alert tone="info">Your subscription ends at the close of this billing period. You can choose a plan again any time.</Alert>}

      <section aria-labelledby="plans-h" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plans-h" className="text-lg font-semibold">Plans</h2>
          {!hasSubscription && (
            <div role="radiogroup" aria-label="Billing interval" className="flex rounded-md border p-0.5 text-sm">
              {(['month', 'year'] as const).map((i) => (
                <button key={i} type="button" role="radio" aria-checked={interval === i} onClick={() => setInterval(i)} className={cn('rounded px-3 py-1', interval === i && 'bg-primary text-primary-foreground')}>
                  {i === 'month' ? 'Monthly' : 'Yearly (2 months free)'}
                </button>
              ))}
            </div>
          )}
        </div>
        <ul className="grid gap-3 sm:grid-cols-2">
          {plans.map((p) => {
            const current = p.id === currentPlan;
            return (
              <li key={p.id} className={cn('grid gap-2 rounded-md border p-4', current && 'border-primary ring-1 ring-primary')}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-semibold">{p.name}</p>
                  <p className="text-sm">{interval === 'year' && !hasSubscription ? p.yearly : p.price}</p>
                </div>
                <p className="text-sm text-muted-foreground">{p.summary}</p>
                {canManage && !current && (p.id !== 'free' || hasSubscription) && (
                  <Button type="button" size="sm" variant={p.id === 'free' ? 'outline' : 'default'} className="justify-self-start" disabled={!!busy} onClick={() => choosePlan(p.id)}>
                    {busy === `plan-${p.id}` && <Loader2 className="animate-spin" />}
                    {hasSubscription ? (p.id === 'free' ? 'Cancel plan' : 'Switch to this plan') : `Choose ${p.name}`}
                  </Button>
                )}
                {current && <p className="text-xs font-medium text-primary">Current plan</p>}
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-muted-foreground">Upgrades apply now and you pay the prorated difference. Downgrades and cancellations take effect at the end of the billing period.</p>
      </section>

      <section aria-labelledby="packs-h" className="grid gap-3">
        <h2 id="packs-h" className="text-lg font-semibold">Add-on packs</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {packs.map((p) => (
            <li key={p.id} className={cn('flex items-center justify-between gap-3 rounded-md border p-3', highlightPack === p.id && 'border-primary ring-1 ring-primary')}>
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-sm text-muted-foreground">{p.price}</p>
              </div>
              {canManage && (
                <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => buyPack(p.id)}>
                  {busy === `pack-${p.id}` && <Loader2 className="animate-spin" />} Buy
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>

      {canManage && hasSubscription && !cancelAtPeriodEnd && (
        <div>
          <Button type="button" variant="ghost" size="sm" className="text-coral" disabled={!!busy} onClick={() => {
            if (!window.confirm('Cancel your subscription at the end of this billing period? Extra workspaces will become read-only on Free.')) return;
            act('cancel', async () => {
              const r = await cancelSubscriptionAction({ orgId });
              if (!r.ok) return fail(r.error);
              setMsg({ tone: 'info', text: 'Cancelled. Your plan stays active until the end of this billing period.' });
              router.refresh();
            });
          }}>Cancel subscription</Button>
        </div>
      )}
    </div>
  );
}
