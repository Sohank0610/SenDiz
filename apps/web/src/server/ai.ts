'use server';
import { AI_CREDIT_COST, captions, fetchPageText, learnBrandVoice, LANGUAGE_CODES, MODELS, repurpose, suggestHashtags, translate, type LanguageCode } from '@sendiz/ai';
import type { PlatformId } from '@sendiz/adapters';
import { usageSummary, writeAudit } from '@sendiz/db';
import { brandVoices, channels, workspaces } from '@sendiz/db/schema';
import { and, eq, inArray, sql } from '@sendiz/db/orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ActionError, guard, run } from '@/lib/action';
import { aiTransport, runAi } from '@/lib/ai-service';
import { db } from '@/lib/db';
import { enabledPlatforms, ssrfFetch } from '@/lib/platform-env';
import { limit } from '@/lib/security/rate-limit';

const language = z.enum(LANGUAGE_CODES).optional();
const platform = z.string().refine((p) => enabledPlatforms().includes(p as PlatformId), 'Unknown channel type');

async function aiGuard(workspaceId: string) {
  const access = await guard({ workspaceId, minWorkspaceRole: 'editor' });
  const rl = await limit('ai:user', access.userId, 20, '1 m');
  if (!rl.success) throw new ActionError(`Too many AI requests. Try again in ${rl.retryAfter}s.`);
  const [ws] = await db().select({ primaryLanguage: workspaces.primaryLanguage }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return { ...access, defaultLanguage: (ws?.primaryLanguage ?? 'en') as LanguageCode };
}

/** Channels of this workspace only (ids from the client are re-checked). */
async function workspaceChannels(workspaceId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await db().select({ id: channels.id, platform: channels.platform, meta: channels.meta }).from(channels).where(and(eq(channels.workspaceId, workspaceId), inArray(channels.id, ids)));
  if (rows.length !== new Set(ids).size) throw new ActionError('One of the selected channels is not in this workspace.');
  return rows;
}

// ------------------------------------------------------------------------- captions (1 credit)
export async function captionsAction(input: { workspaceId: string; idea: string; language?: string; platform?: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), idea: z.string().trim().min(3, 'Describe the post in a few words.').max(4_000), language, platform: platform.optional() }).parse(input);
    const a = await aiGuard(v.workspaceId);
    const lang = v.language ?? a.defaultLanguage;
    return runAi({
      orgId: a.orgId,
      workspaceId: v.workspaceId,
      task: 'captions',
      credits: AI_CREDIT_COST.caption,
      model: MODELS.fast,
      input: { idea: v.idea, lang, platform: v.platform ?? null },
      exec: (t, voice) => captions(t, { idea: v.idea, language: lang, platform: v.platform as PlatformId | undefined, voice }),
    });
  });
}

// ------------------------------------------------------------------------- repurpose (10 credits)
export async function repurposeAction(input: { workspaceId: string; source: string; url?: string; channelIds: string[]; language?: string }) {
  return run(async () => {
    const v = z
      .object({
        workspaceId: z.string().uuid(),
        source: z.string().trim().max(8_000),
        url: z.string().trim().url().max(2_000).optional().or(z.literal('')),
        channelIds: z.array(z.string().uuid()).min(1, 'Pick at least one channel.').max(20),
        language,
      })
      .parse(input);
    if (!v.source && !v.url) throw new ActionError('Write the idea or paste a link to repurpose.');
    const a = await aiGuard(v.workspaceId);
    const lang = v.language ?? a.defaultLanguage;
    const chans = await workspaceChannels(v.workspaceId, v.channelIds);
    const byPlatform = [...new Map(chans.map((c) => [c.platform, c])).values()];
    // The page is fetched only through the SSRF guard and given to the model as data.
    let page: { url: string; text: string } | null = null;
    if (v.url) {
      try {
        page = await fetchPageText(ssrfFetch, v.url);
      } catch (e) {
        throw new ActionError(`Couldn't read that link: ${e instanceof Error ? e.message : 'it is not reachable'}.`);
      }
    }
    const res = await runAi({
      orgId: a.orgId,
      workspaceId: v.workspaceId,
      task: 'repurpose',
      credits: AI_CREDIT_COST.repurpose,
      model: MODELS.smart,
      input: { source: v.source, page, lang, platforms: byPlatform.map((c) => c.platform).sort() },
      exec: (t, voice) =>
        repurpose(t, {
          source: v.source || '(See the page.)',
          page,
          language: lang,
          voice,
          channels: byPlatform.map((c) => ({ platform: c.platform as PlatformId, meta: c.meta as { maxChars?: number } })),
        }),
    });
    // Map each platform's version back to every selected channel of that platform.
    const versions = chans.flatMap((c) => {
      const ver = res.result.versions.find((x) => x.channel === c.platform);
      return ver ? [{ channelId: c.id, ...ver }] : [];
    });
    return { ...res, versions };
  });
}

// ------------------------------------------------------------------------- translate (2 per version)
export async function translateAction(input: { workspaceId: string; items: Array<{ channelId: string; text: string }>; language: string }) {
  return run(async () => {
    const v = z
      .object({ workspaceId: z.string().uuid(), language: z.enum(LANGUAGE_CODES), items: z.array(z.object({ channelId: z.string().uuid(), text: z.string().trim().min(1).max(5_000) })).min(1).max(20) })
      .parse(input);
    const a = await aiGuard(v.workspaceId);
    const chans = await workspaceChannels(v.workspaceId, [...new Set(v.items.map((i) => i.channelId))]);
    const items = v.items.map((i) => ({ id: i.channelId, text: i.text, platform: chans.find((c) => c.id === i.channelId)!.platform as PlatformId }));
    return runAi({
      orgId: a.orgId,
      workspaceId: v.workspaceId,
      task: 'translate',
      credits: AI_CREDIT_COST.translatePerVersion * items.length,
      model: MODELS.fast,
      input: { items, lang: v.language },
      exec: (t, voice) => translate(t, { items, language: v.language, voice }),
    });
  });
}

// ------------------------------------------------------------------------- hashtags (1 credit)
export async function hashtagsAction(input: { workspaceId: string; text: string; platform: string; language?: string }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), text: z.string().trim().min(3).max(5_000), platform, language }).parse(input);
    const a = await aiGuard(v.workspaceId);
    const lang = v.language ?? a.defaultLanguage;
    return runAi({
      orgId: a.orgId,
      workspaceId: v.workspaceId,
      task: 'hashtags',
      credits: AI_CREDIT_COST.hashtags,
      model: MODELS.fast,
      input: { text: v.text, platform: v.platform, lang },
      exec: (t, voice) => suggestHashtags(t, { text: v.text, platform: v.platform as PlatformId, language: lang, voice }),
    });
  });
}

// ------------------------------------------------------------------------- brand voice
const voiceFields = z.object({
  tone: z.string().trim().max(200),
  emojiLevel: z.number().int().min(0).max(3),
  hashtagStyle: z.string().trim().max(200),
  avoidWords: z.array(z.string().trim().min(1).max(60)).max(30),
  ctaStyle: z.string().trim().max(200),
  summary: z.string().trim().max(600),
});

async function saveVoice(orgId: string, workspaceId: string, fields: z.infer<typeof voiceFields>, samples?: string[]) {
  const values = { ...fields, ...(samples ? { samples } : {}), updatedAt: new Date() };
  await db()
    .insert(brandVoices)
    .values({ orgId, workspaceId, ...values })
    .onConflictDoUpdate({ target: brandVoices.workspaceId, set: { ...values, version: sql`${brandVoices.version} + 1` } });
}

/** Learn the voice from sample posts (Sonnet; model cost recorded, no credits charged). */
export async function learnVoiceAction(input: { workspaceId: string; samples: string[] }) {
  return run(async () => {
    const v = z.object({ workspaceId: z.string().uuid(), samples: z.array(z.string().max(3_000)).max(20) }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const rl = await limit('ai:voice', v.workspaceId, 5, '1 h');
    if (!rl.success) throw new ActionError(`You can re-learn the voice again in ${Math.ceil(rl.retryAfter / 60)} min.`);
    const samples = v.samples.map((s) => s.trim()).filter(Boolean);
    const res = await runAi({
      orgId: access.orgId,
      workspaceId: v.workspaceId,
      task: 'brand_voice',
      credits: AI_CREDIT_COST.brandVoice,
      model: MODELS.smart,
      input: { samples },
      exec: (t) => learnBrandVoice(t, samples),
    });
    const p = res.result.profile;
    await saveVoice(access.orgId, v.workspaceId, { tone: p.tone, emojiLevel: p.emoji_level, hashtagStyle: p.hashtag_style, avoidWords: p.avoid_words, ctaStyle: p.cta_style, summary: p.summary }, samples);
    await writeAudit(db(), { action: 'brand_voice.learned', orgId: access.orgId, actorUserId: access.userId, targetType: 'workspace', targetId: v.workspaceId });
    revalidatePath('/app/w', 'layout');
    return p;
  });
}

export async function saveVoiceAction(input: { workspaceId: string } & z.input<typeof voiceFields>) {
  return run(async () => {
    const v = voiceFields.extend({ workspaceId: z.string().uuid() }).parse(input);
    const access = await guard({ workspaceId: v.workspaceId, minWorkspaceRole: 'manager' });
    const { workspaceId, ...fields } = v;
    await saveVoice(access.orgId, workspaceId, fields);
    revalidatePath('/app/w', 'layout');
    return undefined;
  });
}

/** Meter for the composer and settings (80% warning, 100% modal). */
export async function usageAction(input: { workspaceId: string }) {
  return run(async () => {
    const { workspaceId } = z.object({ workspaceId: z.string().uuid() }).parse(input);
    const access = await guard({ workspaceId });
    return usageSummary(db(), access.orgId);
  });
}

/** Whether AI is configured (so the UI can explain instead of failing on click). */
export async function aiAvailableAction() {
  return run(async () => {
    try {
      aiTransport();
      return true;
    } catch {
      return false;
    }
  });
}
