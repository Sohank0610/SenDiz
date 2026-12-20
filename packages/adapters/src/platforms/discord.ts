/**
 * Discord channels via incoming webhooks (discord.com/developers/docs/resources/webhook).
 * The webhook URL contains its token, so it is stored encrypted in Vault like any secret.
 * Mentions are disabled so a post can never ping @everyone.
 */
import { request, str } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type PlatformAdapter } from '../types';

const WEBHOOK_RE = /^https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{17,20})\/([\w-]{60,90})$/;

export async function discordConnect(p: { webhookUrl: string }, ctx: AdapterContext): Promise<ConnectResult> {
  const url = p.webhookUrl.trim();
  if (!WEBHOOK_RE.test(url)) throw new AdapterError('permanent', 'BAD_WEBHOOK', 'Paste a Discord webhook URL (Channel settings → Integrations → Webhooks → Copy URL).');
  const { data } = await request<{ id: string; name: string; channel_id: string; guild_id?: string; avatar?: string | null }>(ctx.fetch, 'Discord', url);
  return {
    externalId: data.id,
    displayName: `${data.name} (Discord)`,
    avatarUrl: data.avatar ? `https://cdn.discordapp.com/avatars/${data.id}/${data.avatar}.png` : null,
    credentials: { webhookUrl: url },
    expiresAt: null,
    scopes: ['webhook'],
    meta: { channelId: data.channel_id, guildId: data.guild_id ?? null },
  };
}

export const discordAdapter: PlatformAdapter = {
  platform: 'discord',
  refreshable: false,
  async refresh() {
    throw new AdapterError('auth', 'NOT_REFRESHABLE', 'Discord webhooks do not expire.');
  },
  async validate(credentials, _meta, ctx) {
    const { data } = await request<{ name: string }>(ctx.fetch, 'Discord', str(credentials.webhookUrl, 'Discord webhook'));
    return { displayName: data.name };
  },
  async publish(input, ctx) {
    const hook = str(input.credentials.webhookUrl, 'Discord webhook');
    const payload = { content: input.text, allowed_mentions: { parse: [] as string[] } };
    let body: FormData | undefined;
    if (input.media.length) {
      body = new FormData();
      body.append('payload_json', JSON.stringify({ ...payload, attachments: input.media.map((m, i) => ({ id: i, description: m.altText ?? undefined })) }));
      for (const [i, m] of input.media.entries()) body.append(`files[${i}]`, new Blob([await m.load()], { type: m.mime }), `${m.id}.${m.mime.split('/')[1]}`);
    }
    const { data } = await request<{ id: string; channel_id: string }>(ctx.fetch, 'Discord', `${hook}?wait=true`, body ? { method: 'POST', body } : { json: payload });
    for (const part of input.thread ?? []) await request(ctx.fetch, 'Discord', `${hook}?wait=true`, { json: { content: part, allowed_mentions: { parse: [] } } });
    const guild = input.meta.guildId as string | null;
    return { externalId: data.id, url: guild ? `https://discord.com/channels/${guild}/${data.channel_id}/${data.id}` : null };
  },
  async fetchMetrics() {
    return null; // webhooks cannot read reactions
  },
  async delete(credentials, _meta, externalId, ctx) {
    await request(ctx.fetch, 'Discord', `${str(credentials.webhookUrl, 'Discord webhook')}/messages/${externalId}`, { method: 'DELETE' });
  },
};
