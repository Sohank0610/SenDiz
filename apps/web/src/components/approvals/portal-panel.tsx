'use client';
import { Alert, Badge, Button, Input, Label } from '@sendiz/ui';
import { Copy } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { createPortalLinkAction, customDomainAction, revokePortalLinkAction } from '@/server/portal';

export interface PortalRow { id: string; label: string; expiresAt: string; lastUsedAt: string | null; revoked: boolean }

export function PortalPanel(props: { workspaceId: string; rows: PortalRow[]; available: boolean; agency: boolean; domain: string; domainVerified: boolean; cnameTarget: string }) {
  const router = useRouter();
  const [label, setLabel] = useState('');
  const [password, setPassword] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [domain, setDomain] = useState(props.domain);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success' | 'warning'; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!props.available) return <Alert tone="info">The client portal is on the Pro and Agency plans. <a className="underline" href="/app/billing">See plans</a></Alert>;
  const date = (s: string) => new Date(s).toLocaleDateString();

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">Clients see this brand's calendar, approvals and monthly reports. They can't change anything or see your other workspaces.</p>
      {props.rows.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {props.rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
              <span><span className="font-semibold">{r.label}</span> <span className="text-muted-foreground">· expires {date(r.expiresAt)}{r.lastUsedAt ? ` · last opened ${date(r.lastUsedAt)}` : ''}</span></span>
              {r.revoked ? <Badge tone="danger">Revoked</Badge> : <Button size="sm" variant="ghost" disabled={pending} onClick={() => start(async () => { await revokePortalLinkAction({ workspaceId: props.workspaceId, id: r.id }); router.refresh(); })}>Revoke</Button>}
            </li>
          ))}
        </ul>
      )}
      <form className="grid gap-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); start(async () => { setMsg(null); const r = await createPortalLinkAction({ workspaceId: props.workspaceId, label, password: password || undefined }); if (!r.ok) return setMsg({ tone: 'error', text: r.error }); setLink(r.data.link); setLabel(''); setPassword(''); router.refresh(); }); }}>
        <div className="flex flex-col gap-1.5"><Label htmlFor="pl-label">Who is it for</Label><Input id="pl-label" required maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Priya at Chai Co" /></div>
        <div className="flex flex-col gap-1.5"><Label htmlFor="pl-pw">Password (optional)</Label><Input id="pl-pw" minLength={6} maxLength={100} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <Button type="submit" className="self-end" disabled={pending || !label.trim()}>Create portal link</Button>
      </form>
      {link && (
        <div className="flex items-center gap-2">
          <Input readOnly value={link} aria-label="Portal link" onFocus={(e) => e.currentTarget.select()} />
          <Button variant="outline" size="icon" aria-label="Copy link" onClick={() => navigator.clipboard.writeText(link)}><Copy /></Button>
        </div>
      )}
      <section className="flex flex-col gap-3 border-t pt-5">
        <h4 className="text-sm">Your own domain</h4>
        {!props.agency ? <p className="text-sm text-muted-foreground">Agency plan: show the portal on your own domain, like clients.youragency.com.</p> : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-64 flex-1 flex-col gap-1.5"><Label htmlFor="pl-domain">Domain</Label><Input id="pl-domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="clients.youragency.com" /></div>
              <Button variant="secondary" disabled={pending} onClick={() => start(async () => { const r = await customDomainAction({ workspaceId: props.workspaceId, domain }); setMsg(r.ok ? { tone: 'success', text: r.data.domain ? `Saved. Add a CNAME record for ${r.data.domain} pointing to ${r.data.target}, then press Check.` : 'Custom domain removed.' } : { tone: 'error', text: r.error }); router.refresh(); })}>Save</Button>
              {props.domain && <Button variant="outline" disabled={pending} onClick={() => start(async () => { const r = await customDomainAction({ workspaceId: props.workspaceId, domain, verify: true }); setMsg(r.ok ? (r.data.verified ? { tone: 'success', text: 'CNAME found. The portal is live on your domain.' } : { tone: 'warning', text: `No CNAME to ${r.data.target} yet. DNS changes can take an hour.` }) : { tone: 'error', text: r.error }); router.refresh(); })}>Check</Button>}
            </div>
            {props.domain && <p className="text-sm">{props.domainVerified ? <Badge tone="success">Verified</Badge> : <Badge tone="warning">Waiting for CNAME → {props.cnameTarget}</Badge>}</p>}
            <p className="text-xs text-muted-foreground">Add the domain to the hosting project too (Vercel → Domains) so it gets a TLS certificate automatically.</p>
          </>
        )}
      </section>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
