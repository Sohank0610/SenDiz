'use client';
import { Alert, Button, Input, Label } from '@sendiz/ui';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { disconnectTelegramAction, savePreferencesAction, saveWhatsAppContactAction, telegramLinkAction } from '@/server/notifications';

const CH = [
  { id: 'email', label: 'Email' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'whatsapp', label: 'WhatsApp' },
] as const;

export function NotificationsForm(props: {
  orgId: string;
  allowed: string[];
  kinds: { kind: string; label: string; channels: string[] }[];
  telegramLinked: boolean;
  telegramAvailable: boolean;
  whatsapp: { phone: string; consent: boolean; optedOut: boolean };
}) {
  const router = useRouter();
  const [prefs, setPrefs] = useState<Record<string, string[]>>(Object.fromEntries(props.kinds.map((k) => [k.kind, k.channels])));
  const [phone, setPhone] = useState(props.whatsapp.phone);
  const [consent, setConsent] = useState(props.whatsapp.consent);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'warning' | 'info'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const toggle = (kind: string, ch: string) => setPrefs((p) => ({ ...p, [kind]: p[kind]!.includes(ch) ? p[kind]!.filter((c) => c !== ch) : [...p[kind]!, ch] }));

  return (
    <div className="flex flex-col gap-8">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-2 font-normal">Alert</th>
              {CH.map((c) => <th key={c.id} className="py-2 text-center font-normal">{c.label}{!props.allowed.includes(c.id) && <span className="block text-[11px]">upgrade</span>}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {props.kinds.map((k) => (
              <tr key={k.kind}>
                <td className="py-3 pr-3">{k.label}</td>
                {CH.map((c) => (
                  <td key={c.id} className="py-3 text-center">
                    <input type="checkbox" aria-label={`${k.label} by ${c.label}`} disabled={!props.allowed.includes(c.id)} checked={prefs[k.kind]!.includes(c.id) && props.allowed.includes(c.id)} onChange={() => toggle(k.kind, c.id)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted-foreground">Telegram comes with Starter and above; WhatsApp alerts with Pro and Agency (each uses one WhatsApp message).</p>
        <Button className="mt-4" disabled={pending} onClick={() => start(async () => { const r = await savePreferencesAction({ orgId: props.orgId, prefs }); setMsg(r.ok ? { tone: 'success', text: 'Alert settings saved.' } : { tone: 'error', text: r.error }); })}>Save alert settings</Button>
      </div>

      <section className="flex flex-col gap-3 border-t pt-6">
        <h4 className="text-sm">Telegram</h4>
        {props.telegramLinked ? (
          <div className="flex items-center gap-3 text-sm"><span>Connected.</span><Button variant="ghost" size="sm" onClick={() => start(async () => { await disconnectTelegramAction(); router.refresh(); })}>Disconnect</Button></div>
        ) : props.telegramAvailable ? (
          <Button variant="outline" className="self-start" disabled={pending} onClick={() => start(async () => { const r = await telegramLinkAction(); if (r.ok) window.open(r.data.url, '_blank', 'noopener'); else setMsg({ tone: 'error', text: r.error }); })}>Connect Telegram</Button>
        ) : (
          <p className="text-sm text-muted-foreground">Telegram alerts are not set up on this server yet.</p>
        )}
      </section>

      <section className="flex flex-col gap-3 border-t pt-6">
        <h4 className="text-sm">WhatsApp</h4>
        {props.whatsapp.optedOut && <Alert tone="warning">You replied STOP. Reply START to the SenDiz WhatsApp number to turn alerts back on.</Alert>}
        <div className="flex max-w-sm flex-col gap-1.5">
          <Label htmlFor="wa-phone">Your WhatsApp number</Label>
          <Input id="wa-phone" inputMode="tel" placeholder="+919812345678" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[\s-]/g, ''))} />
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={consent} disabled={!phone} onChange={(e) => setConsent(e.target.checked)} /> I agree to get SenDiz alerts on WhatsApp. Reply STOP any time to stop.</label>
        <Button variant="secondary" className="self-start" disabled={pending} onClick={() => start(async () => { const r = await saveWhatsAppContactAction({ phone, consent }); setMsg(r.ok ? { tone: 'success', text: 'WhatsApp number saved.' } : { tone: 'error', text: r.error }); router.refresh(); })}>Save number</Button>
      </section>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
