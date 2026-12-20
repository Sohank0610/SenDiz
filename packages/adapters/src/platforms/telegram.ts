/**
 * Telegram channels via the SenDiz bot (core.telegram.org/bots/api). The user adds the bot as a
 * channel admin with "Post messages"; SenDiz stores only the chat id. The bot token is the
 * platform credential (TELEGRAM_BOT_TOKEN), passed in ctx.app.clientSecret.
 */
import { request } from '../http';
import { AdapterError, type AdapterContext, type ConnectResult, type MediaItem, type PlatformAdapter } from '../types';
import { isVideo } from '../media/magic';

interface TgResponse<T> {
  ok: boolean;
  result: T;
  description?: string;
  parameters?: { retry_after?: number };
}

function botUrl(ctx: AdapterContext, method: string) {
  const token = ctx.app?.clientSecret;
  if (!token) throw new AdapterError('permanent', 'APP_NOT_CONFIGURED', 'TELEGRAM_BOT_TOKEN is not configured.');
  return `https://api.telegram.org/bot${token}/${method}`;
}

async function call<T>(ctx: AdapterContext, method: string, init: { json?: unknown; body?: FormData }): Promise<T> {
  try {
    const { data } = await request<TgResponse<T>>(ctx.fetch, 'Telegram', botUrl(ctx, method), { method: 'POST', ...init });
    return data.result;
  } catch (e) {
    if (e instanceof AdapterError && e.status === 400) {
      throw new AdapterError('permanent', 'TELEGRAM_BAD_REQUEST', `Telegram rejected the message: ${e.message.replace(/^.*?:\s*/, '')}`);
    }
    if (e instanceof AdapterError && e.status === 403) {
      throw new AdapterError('auth', 'BOT_REMOVED', 'The SenDiz bot is no longer an admin of this channel. Add it back with "Post messages" rights.');
    }
    throw e;
  }
}

export async function telegramConnect(p: { chat: string }, ctx: AdapterContext): Promise<ConnectResult> {
  const chatRef = p.chat.trim().replace(/^https?:\/\/t\.me\//, '@').replace(/^(?!@|-)/, '@');
  const chat = await call<{ id: number; title: string; username?: string; type: string }>(ctx, 'getChat', { json: { chat_id: chatRef } });
  if (chat.type !== 'channel') throw new AdapterError('permanent', 'NOT_A_CHANNEL', 'That is not a Telegram channel.');
  const me = await call<{ id: number; username: string }>(ctx, 'getMe', { json: {} });
  const member = await call<{ status: string; can_post_messages?: boolean }>(ctx, 'getChatMember', { json: { chat_id: chat.id, user_id: me.id } });
  if (member.status !== 'administrator' || member.can_post_messages === false) {
    throw new AdapterError('permanent', 'BOT_NOT_ADMIN', `Add @${me.username} as an admin of the channel with "Post messages" permission, then try again.`);
  }
  return {
    externalId: String(chat.id),
    displayName: chat.title,
    avatarUrl: null,
    credentials: {},
    expiresAt: null,
    scopes: ['post_messages'],
    meta: { chatId: chat.id, username: chat.username ?? null },
  };
}

function file(form: FormData, field: string, m: MediaItem, bytes: Uint8Array<ArrayBuffer>) {
  form.append(field, new Blob([bytes], { type: m.mime }), `${m.id}.${m.mime.split('/')[1]}`);
}

export const telegramAdapter: PlatformAdapter = {
  platform: 'telegram',
  refreshable: false,
  async refresh() {
    throw new AdapterError('auth', 'NOT_REFRESHABLE', 'Telegram channels use the SenDiz bot and do not expire.');
  },
  async validate(_c, meta, ctx) {
    const chat = await call<{ title: string }>(ctx, 'getChat', { json: { chat_id: meta.chatId } });
    return { displayName: chat.title };
  },
  async publish(input, ctx) {
    const chatId = input.meta.chatId;
    let messageId: number;
    if (input.media.length === 0) {
      const r = await call<{ message_id: number }>(ctx, 'sendMessage', { json: { chat_id: chatId, text: input.text } });
      messageId = r.message_id;
    } else if (input.media.length === 1) {
      const m = input.media[0]!;
      const form = new FormData();
      form.append('chat_id', String(chatId));
      if (input.text) form.append('caption', input.text);
      file(form, isVideo(m.mime) ? 'video' : 'photo', m, await m.load());
      const r = await call<{ message_id: number }>(ctx, isVideo(m.mime) ? 'sendVideo' : 'sendPhoto', { body: form });
      messageId = r.message_id;
    } else {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      const group = [];
      for (const [i, m] of input.media.entries()) {
        file(form, `file${i}`, m, await m.load());
        group.push({ type: isVideo(m.mime) ? 'video' : 'photo', media: `attach://file${i}`, ...(i === 0 && input.text ? { caption: input.text } : {}) });
      }
      form.append('media', JSON.stringify(group));
      const r = await call<{ message_id: number }[]>(ctx, 'sendMediaGroup', { body: form });
      messageId = r[0]!.message_id;
    }
    for (const part of input.thread ?? []) await call(ctx, 'sendMessage', { json: { chat_id: chatId, text: part } });
    const username = input.meta.username as string | null;
    return { externalId: String(messageId), url: username ? `https://t.me/${username}/${messageId}` : null };
  },
  // Bots cannot read channel history: no reconcile.
  async fetchMetrics() {
    return null; // view counts are not exposed to bots
  },
  async delete(_c, meta, externalId, ctx) {
    await call(ctx, 'deleteMessage', { json: { chat_id: meta.chatId, message_id: Number(externalId) } });
  },
};
