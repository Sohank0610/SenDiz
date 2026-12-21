import 'server-only';
/**
 * One path for every AI call (spec B6): brand voice -> 24 h cache -> credit and spend-ceiling
 * check -> model call -> charge on success (tokens and cost recorded) -> cache.
 * Callers authorize with guard() first; org and workspace ids come from that, never the client.
 */
import { aiCacheKey, AiError, AnthropicTransport, injectionSignals, outputLeaks, type AiTask, type BrandVoice, type StepMeta, type Transport } from '@sendiz/ai';
import { aiCacheGet, aiCacheSet, assertAiAllowance, chargeAi, QuotaError, recordAiCostOnly, writeAudit } from '@sendiz/db';
import { brandVoices } from '@sendiz/db/schema';
import { eq } from '@sendiz/db/orm';
import { ActionError } from './action';
import { db } from './db';

let transport: Transport | undefined;
export function aiTransport(): Transport {
  if (!process.env.ANTHROPIC_API_KEY) throw new ActionError('AI writing is not set up on this server yet (ANTHROPIC_API_KEY is missing).');
  transport ??= new AnthropicTransport(process.env.ANTHROPIC_API_KEY);
  return transport;
}

export async function loadVoice(workspaceId: string): Promise<BrandVoice | null> {
  const [v] = await db().select().from(brandVoices).where(eq(brandVoices.workspaceId, workspaceId));
  if (!v) return null;
  return { tone: v.tone, emojiLevel: v.emojiLevel, hashtagStyle: v.hashtagStyle, avoidWords: v.avoidWords, ctaStyle: v.ctaStyle, summary: v.summary, version: v.version };
}

export interface AiRun<T> {
  orgId: string;
  workspaceId: string;
  task: AiTask;
  credits: number;
  model: string;
  /** Everything that determines the output (used for the cache key). */
  input: unknown;
  exec: (t: Transport, voice: BrandVoice | null) => Promise<T & StepMeta>;
}

export async function runAi<T>(r: AiRun<T>): Promise<{ result: T; cached: boolean; credits: number }> {
  const voice = await loadVoice(r.workspaceId);
  const key = aiCacheKey({ workspaceId: r.workspaceId, task: r.task, model: r.model, brandVoiceVersion: voice?.version ?? 0, input: r.input });
  const hit = await aiCacheGet<T>(db(), key, r.workspaceId);
  if (hit) return { result: hit, cached: true, credits: 0 };

  try {
    await assertAiAllowance(db(), r.orgId, r.credits);
  } catch (e) {
    if (e instanceof QuotaError) throw new ActionError(e.message, e.kind);
    throw e;
  }

  // Spec B9: log injection attempts (the prompts already treat user text as data).
  const signals = injectionSignals(JSON.stringify(r.input));
  if (signals.length) await writeAudit(db(), { action: 'ai.injection_suspected', orgId: r.orgId, targetType: 'workspace', targetId: r.workspaceId, meta: { task: r.task, signals } });

  let out: T & StepMeta;
  try {
    out = await r.exec(aiTransport(), voice);
  } catch (e) {
    if (e instanceof AiError) {
      const spent = e as AiError & { usage?: StepMeta['usage']; costMicros?: number };
      if (spent.costMicros) {
        await recordAiCostOnly(db(), { orgId: r.orgId, workspaceId: r.workspaceId, costMicros: spent.costMicros, task: r.task, model: r.model, inputTokens: spent.usage?.inputTokens ?? 0, outputTokens: spent.usage?.outputTokens ?? 0 });
      }
      throw new ActionError(e.message);
    }
    throw e;
  }

  await chargeAi(db(), {
    orgId: r.orgId,
    workspaceId: r.workspaceId,
    credits: r.credits,
    costMicros: out.costMicros,
    task: r.task,
    model: out.model,
    inputTokens: out.usage.inputTokens + out.usage.cacheReadTokens + out.usage.cacheWriteTokens,
    outputTokens: out.usage.outputTokens,
  });
  const { usage: _u, costMicros: _c, attempts: _a, model: _m, ...result } = out;
  // Output filter: a reply that repeats our system prompt or contains a secret is never shown.
  const leaks = outputLeaks(JSON.stringify(result));
  if (leaks.length) {
    await writeAudit(db(), { action: 'ai.output_blocked', orgId: r.orgId, targetType: 'workspace', targetId: r.workspaceId, meta: { task: r.task, leaks } });
    throw new ActionError('The AI reply was withheld by a safety check. Please rephrase and try again.');
  }
  await aiCacheSet(db(), { key, orgId: r.orgId, workspaceId: r.workspaceId, task: r.task, result });
  return { result: result as T, cached: false, credits: r.credits };
}
