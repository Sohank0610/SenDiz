/** Models, prices and credit units (spec Part B6/B7). Costs are integer micro-USD. */
export const MODELS = {
  /** Captions, translate, hashtags. */
  fast: 'claude-haiku-5-5',
  /** Brand voice, repurpose. */
  smart: 'claude-sonnet-5-5',
} as const;
export type ModelId = (typeof MODELS)[keyof typeof MODELS];

/** Micro-USD per token (list price per million tokens == micro-USD per token). */
export const PRICES: Record<ModelId, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const ZERO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

export function costMicros(model: ModelId, u: TokenUsage): number {
  const p = PRICES[model];
  return Math.ceil(u.inputTokens * p.input + u.outputTokens * p.output + u.cacheReadTokens * p.cacheRead + u.cacheWriteTokens * p.cacheWrite);
}

/** Credits charged per successful call. */
export const AI_CREDIT_COST = {
  brandVoice: 0,
  caption: 1,
  repurpose: 10,
  translatePerVersion: 2,
  hashtags: 1,
} as const;
export type AiTask = 'brand_voice' | 'captions' | 'repurpose' | 'translate' | 'hashtags';

/** One AI credit is about $0.002 of model cost. */
export const CREDIT_MICROS = 2_000;
