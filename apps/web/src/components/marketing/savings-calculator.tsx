'use client';
import { useId, useState } from 'react';

/**
 * Compares SenDiz's flat price with a per-seat or per-channel tool. The comparison prices are
 * inputs the visitor sets (pre-filled with example values), not claims about a named product.
 */
export function SavingsCalculator({ sendizMonthly, packUsdCents, agencyWorkspaces }: { sendizMonthly: { pro: number; agency: number }; packUsdCents: number; agencyWorkspaces: number }) {
  const id = useId();
  const [brands, setBrands] = useState(5);
  const [channels, setChannels] = useState(4);
  const [people, setPeople] = useState(4);
  const [perChannel, setPerChannel] = useState(6);
  const [perSeat, setPerSeat] = useState(25);
  const totalChannels = brands * channels;
  const onPro = brands <= 3 && totalChannels <= 25;
  // USD; over the Agency workspace limit, add packs of 5 extra workspaces.
  const extraPacks = onPro ? 0 : Math.max(0, Math.ceil((brands - agencyWorkspaces) / 5));
  const sendiz = ((onPro ? sendizMonthly.pro : sendizMonthly.agency) + extraPacks * packUsdCents) / 100;
  const other = Math.max(totalChannels * perChannel, people * perSeat);
  const save = Math.round(Math.max(0, other - sendiz));
  const field = (label: string, v: number, set: (n: number) => void, min: number, max: number, prefix = '') => (
    <label className="flex flex-col gap-1.5 text-sm" htmlFor={`${id}-${label}`}>
      <span className="text-foreground/80">{label}</span>
      <div className="flex items-center gap-2 rounded-md border border-input bg-white/[0.03] px-3">
        {prefix && <span className="text-muted-foreground">{prefix}</span>}
        <input id={`${id}-${label}`} type="number" inputMode="numeric" min={min} max={max} value={v} onChange={(e) => set(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} className="h-10 w-full bg-transparent outline-none" />
      </div>
    </label>
  );
  return (
    <div className="glass grid gap-8 rounded-lg p-6 md:grid-cols-[1fr_auto] md:p-8">
      <div className="grid gap-4 sm:grid-cols-3">
        {field('Brands or clients', brands, setBrands, 1, 50)}
        {field('Channels per brand', channels, setChannels, 1, 10)}
        {field('People on your team', people, setPeople, 1, 50)}
        {field('Other tool: price per channel', perChannel, setPerChannel, 0, 200, '$')}
        {field('Other tool: price per seat', perSeat, setPerSeat, 0, 500, '$')}
        <p className="self-end text-xs text-muted-foreground">Change the example prices to match the tool you use today.</p>
      </div>
      <div className="flex min-w-56 flex-col justify-center gap-2 border-t border-white/10 pt-6 md:border-l md:border-t-0 md:pl-8 md:pt-0" aria-live="polite">
        <p className="text-sm text-muted-foreground">Other tool, per month</p>
        <p className="font-display-tight text-2xl">${other.toLocaleString('en-US')}</p>
        <p className="text-sm text-muted-foreground">SenDiz {onPro ? 'Pro' : 'Agency'}{extraPacks ? ` + ${extraPacks} workspace pack${extraPacks > 1 ? 's' : ''}` : ''}, per month</p>
        <p className="font-display-tight text-2xl text-primary">${sendiz.toLocaleString('en-US')}</p>
        <p className="mt-2 text-sm">{save > 0 ? <>You keep <span className="font-semibold text-emerald">${save.toLocaleString('en-US')}</span> a month.</> : 'SenDiz costs about the same here, with approvals and unlimited teammates included.'}</p>
      </div>
    </div>
  );
}
