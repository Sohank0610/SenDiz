'use client';
import { Alert, Button, Input, Label } from '@sendiz/ui';
import { Unplug } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { connectBlueskyAction, connectDiscordAction, connectTelegramAction, disconnectChannelAction } from '@/server/channels';
import { ChannelBadge, type ChannelStatus } from './channel-badge';
import { PlatformIcon } from './platform-icon';

export interface ChannelRow {
  id: string;
  platform: string;
  displayName: string;
  status: ChannelStatus;
  tokenExpiresAt: string | null;
  lastError: string | null;
  disconnected: boolean;
}

const NAMES = { instagram: 'Instagram', x: 'X', linkedin: 'LinkedIn', mastodon: 'Mastodon', bluesky: 'Bluesky', telegram: 'Telegram', discord: 'Discord' };

type Form = null | 'mastodon' | 'bluesky' | 'telegram' | 'discord';

export function ChannelsPanel({ workspaceId, returnTo, channels, telegramBot, notice, notSetUp = [] }: { /** Platforms SenDiz has no app keys for yet. */ notSetUp?: string[]; workspaceId: string; returnTo: string; channels: ChannelRow[]; telegramBot?: string; notice?: { tone: 'success' | 'error'; text: string } }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(null);
  const [v, setV] = useState({ instance: '', identifier: '', appPassword: '', chat: '', webhookUrl: '' });
  const [msg, setMsg] = useState(notice ?? null);
  const [pending, start] = useTransition();
  const oauth = (p: string, extra = '') => `/api/channels/connect/${p}?workspace=${workspaceId}&return=${encodeURIComponent(returnTo)}${extra}`;
  const done = (r: { ok: boolean; error?: string }, ok: string) => {
    if (!r.ok) return setMsg({ tone: 'error', text: r.error ?? 'Failed' });
    setMsg({ tone: 'success', text: ok });
    setForm(null);
    router.refresh();
  };

  return (
    <div className="grid gap-4" id="channels">
      {channels.length > 0 && (
        <ul className="divide-y rounded-md border">
          {channels.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="flex min-w-0 items-center gap-2">
                <PlatformIcon platform={c.platform} />
                <span className="truncate text-sm font-medium">{c.displayName}</span>
                <ChannelBadge status={c.status} expiresAt={c.tokenExpiresAt} />
              </span>
              <span className="flex items-center gap-2">
                {(c.status === 'broken' || c.status === 'expiring') && ['instagram', 'x', 'linkedin'].includes(c.platform) && (
                  <Button asChild size="sm" variant="outline"><a href={oauth(c.platform)}>Reconnect</a></Button>
                )}
                {!c.disconnected && (
                  <Button size="sm" variant="ghost" aria-label={`Disconnect ${c.displayName}`} disabled={pending} onClick={() => {
                    if (!window.confirm(`Disconnect ${c.displayName}? Its tokens are deleted and scheduled posts to it will stop.`)) return;
                    start(async () => done(await disconnectChannelAction({ workspaceId, channelId: c.id }), 'Disconnected.'));
                  }}>
                    <Unplug />
                  </Button>
                )}
              </span>
              {c.status === 'broken' && c.lastError && !c.disconnected && <p className="w-full text-xs text-coral">{c.lastError}</p>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {(['instagram', 'x', 'linkedin'] as const).filter((p) => !notSetUp.includes(p)).map((p) => (
          <Button key={p} asChild variant="outline" size="sm"><a href={oauth(p)}><PlatformIcon platform={p} /> {NAMES[p]}</a></Button>
        ))}
        {(['bluesky', 'mastodon', 'discord', 'telegram'] as const).filter((p) => !notSetUp.includes(p)).map((p) => (
          <Button key={p} variant={form === p ? 'secondary' : 'outline'} size="sm" onClick={() => setForm(form === p ? null : p)}>
            <PlatformIcon platform={p} /> {NAMES[p]}
          </Button>
        ))}
      </div>
      {notSetUp.length > 0 && <p className="text-xs text-muted-foreground">Not available yet: {notSetUp.map((p) => NAMES[p as keyof typeof NAMES] ?? p).join(', ')}. SenDiz still needs its app keys for {notSetUp.length > 1 ? 'these' : 'this'}.</p>}
      {form === 'mastodon' && (
        <form className="grid gap-2 rounded-md border p-4" onSubmit={(e) => { e.preventDefault(); window.location.href = oauth('mastodon', `&instance=${encodeURIComponent(v.instance)}`); }}>
          <Label htmlFor="instance">Your Mastodon server</Label>
          <Input id="instance" placeholder="mastodon.social" required value={v.instance} onChange={(e) => setV({ ...v, instance: e.target.value })} />
          <Button type="submit" size="sm" className="justify-self-start">Continue to Mastodon</Button>
        </form>
      )}
      {form === 'bluesky' && (
        <form className="grid gap-2 rounded-md border p-4" onSubmit={(e) => { e.preventDefault(); start(async () => done(await connectBlueskyAction({ workspaceId, identifier: v.identifier, appPassword: v.appPassword }), 'Bluesky connected.')); }}>
          <Label htmlFor="bsky-id">Handle</Label>
          <Input id="bsky-id" placeholder="yourbrand.bsky.social" required value={v.identifier} onChange={(e) => setV({ ...v, identifier: e.target.value })} />
          <Label htmlFor="bsky-pw">App Password</Label>
          <Input id="bsky-pw" placeholder="xxxx-xxxx-xxxx-xxxx" autoComplete="off" required value={v.appPassword} onChange={(e) => setV({ ...v, appPassword: e.target.value })} />
          <p className="text-xs text-muted-foreground">Create one in Bluesky: Settings → Privacy and security → App passwords. Never use your main password.</p>
          <Button type="submit" size="sm" className="justify-self-start" disabled={pending}>Connect Bluesky</Button>
        </form>
      )}
      {form === 'telegram' && (
        <form className="grid gap-2 rounded-md border p-4" onSubmit={(e) => { e.preventDefault(); start(async () => done(await connectTelegramAction({ workspaceId, chat: v.chat }), 'Telegram channel connected.')); }}>
          <p className="text-sm">1. Add {telegramBot ? <b>@{telegramBot}</b> : 'the SenDiz bot'} to your channel as an admin with “Post messages”. 2. Enter the channel’s @username or link.</p>
          <Label htmlFor="tg">Channel</Label>
          <Input id="tg" placeholder="@yourchannel" required value={v.chat} onChange={(e) => setV({ ...v, chat: e.target.value })} />
          <Button type="submit" size="sm" className="justify-self-start" disabled={pending}>Connect Telegram</Button>
        </form>
      )}
      {form === 'discord' && (
        <form className="grid gap-2 rounded-md border p-4" onSubmit={(e) => { e.preventDefault(); start(async () => done(await connectDiscordAction({ workspaceId, webhookUrl: v.webhookUrl }), 'Discord channel connected.')); }}>
          <Label htmlFor="dc">Webhook URL</Label>
          <Input id="dc" placeholder="https://discord.com/api/webhooks/…" autoComplete="off" required value={v.webhookUrl} onChange={(e) => setV({ ...v, webhookUrl: e.target.value })} />
          <p className="text-xs text-muted-foreground">Discord: Channel settings → Integrations → Webhooks → New webhook → Copy URL.</p>
          <Button type="submit" size="sm" className="justify-self-start" disabled={pending}>Connect Discord</Button>
        </form>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    </div>
  );
}
