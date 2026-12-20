/**
 * Model access. `generate()` asks for structured JSON, validates it with Zod plus a
 * caller-supplied check, and retries up to 2 times with the validation errors included
 * (spec B6). The model is given no tools.
 */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import { addUsage, costMicros, MODELS, PRICES, ZERO_USAGE, type ModelId, type TokenUsage } from './models';

export const MAX_RETRIES = 2;

export type AiErrorCode = 'refused' | 'invalid_output' | 'unavailable' | 'not_configured';
export class AiError extends Error {
  constructor(
    public code: AiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type Turn = { role: 'user' | 'assistant'; content: string };

export interface TransportRequest {
  model: ModelId;
  system: string;
  /** Stable per-workspace context (brand voice); cached with prompt caching. */
  context: string | null;
  messages: Turn[];
  schema: z.ZodType;
  maxTokens: number;
  effort: 'low' | 'medium' | 'high';
}

export interface TransportResponse {
  /** Parsed JSON (already schema-shaped by the API), or null if none could be parsed. */
  parsed: unknown;
  raw: string;
  stopReason: string | null;
  usage: TokenUsage;
  /** The model that actually answered (a server-side fallback may differ). */
  servedBy: string;
}

/** One API round trip. Swappable so tests run without the network. */
export interface Transport {
  send(req: TransportRequest): Promise<TransportResponse>;
}

export interface GenerateRequest<T> {
  model: ModelId;
  system: string;
  context?: string | null;
  user: string;
  schema: z.ZodType<T>;
  maxTokens?: number;
  effort?: 'low' | 'medium' | 'high';
  /** Extra checks; returned problems trigger a retry with these messages. */
  check?: (data: T) => string[];
}

export interface GenerateResult<T> {
  data: T;
  usage: TokenUsage;
  costMicros: number;
  attempts: number;
  /** Problems still present after the last retry (the caller enforces or rejects). */
  problems: string[];
}

export async function generate<T>(transport: Transport, req: GenerateRequest<T>): Promise<GenerateResult<T>> {
  const messages: Turn[] = [{ role: 'user', content: req.user }];
  let usage = ZERO_USAGE;
  let cost = 0;
  let last: { data: T; problems: string[] } | null = null;
  let lastError = 'The response was not valid JSON for the schema.';
  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    const res = await transport.send({
      model: req.model,
      system: req.system,
      context: req.context ?? null,
      messages,
      schema: req.schema,
      maxTokens: req.maxTokens ?? (req.model === MODELS.smart ? 16_000 : 8_000),
      effort: req.effort ?? 'low',
    });
    usage = addUsage(usage, res.usage);
    cost += costMicros((res.servedBy in PRICES ? res.servedBy : req.model) as ModelId, res.usage);
    if (res.stopReason === 'refusal') throw new AiError('refused', 'The AI declined this request. Try rewording the source text.');
    const parsed = req.schema.safeParse(res.parsed);
    let problems: string[];
    if (!parsed.success) {
      problems = parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`);
      lastError = problems.join('; ');
    } else {
      problems = req.check ? req.check(parsed.data) : [];
      last = { data: parsed.data, problems };
      if (problems.length === 0) return { data: parsed.data, usage, costMicros: cost, attempts: attempt, problems: [] };
    }
    if (attempt <= MAX_RETRIES) {
      messages.push({ role: 'assistant', content: res.raw || '{}' });
      messages.push({
        role: 'user',
        content: `Your JSON did not pass validation:\n- ${problems.join('\n- ')}\nFix every problem and return the complete corrected JSON.`,
      });
    }
  }
  if (last) return { data: last.data, usage, costMicros: cost, attempts: MAX_RETRIES + 1, problems: last.problems };
  throw Object.assign(new AiError('invalid_output', `The AI returned an unusable answer. ${lastError}`), { usage, costMicros: cost });
}

/** Real transport: Anthropic Messages API with structured outputs and prompt caching. */
export class AnthropicTransport implements Transport {
  private client: Anthropic;
  constructor(apiKey?: string) {
    this.client = new Anthropic({ ...(apiKey ? { apiKey } : {}), timeout: 90_000, maxRetries: 2 });
  }

  async send(req: TransportRequest): Promise<TransportResponse> {
    const system: Anthropic.Beta.BetaTextBlockParam[] = req.context
      ? [{ type: 'text', text: req.system }, { type: 'text', text: req.context, cache_control: { type: 'ephemeral' } }]
      : [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }];
    // Sonnet 5.5 supports server-side refusal fallbacks; Haiku 5.5 does not.
    const fallback = req.model === MODELS.smart ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {};
    try {
      const res = await this.client.beta.messages.parse({
        model: req.model,
        max_tokens: req.maxTokens,
        system,
        messages: req.messages,
        output_config: { effort: req.effort, format: betaZodOutputFormat(req.schema) },
        ...fallback,
      });
      const raw = res.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      return {
        parsed: res.parsed_output ?? null,
        raw,
        stopReason: res.stop_reason,
        servedBy: res.model,
        usage: {
          inputTokens: res.usage.input_tokens,
          outputTokens: res.usage.output_tokens,
          cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
        },
      };
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new AiError('not_configured', 'AI is not configured (invalid API key).');
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError) {
        throw new AiError('unavailable', 'The AI service is busy. Please try again in a minute.');
      }
      if (e instanceof Anthropic.APIError) throw new AiError('unavailable', `The AI request failed (${e.status ?? 'network'}).`);
      // The SDK throws an AnthropicError when the reply cannot be parsed into the schema:
      // treat that as invalid output so generate() retries. Anything else is a real bug.
      if (e instanceof Anthropic.AnthropicError) return { parsed: null, raw: '', stopReason: null, servedBy: req.model, usage: ZERO_USAGE };
      throw e;
    }
  }
}

/** Scripted transport for tests and local dev without a key. */
export class FakeTransport implements Transport {
  public calls: TransportRequest[] = [];
  constructor(private script: Array<(req: TransportRequest) => unknown>) {}
  async send(req: TransportRequest): Promise<TransportResponse> {
    this.calls.push(structuredClone({ ...req, schema: undefined }) as unknown as TransportRequest);
    const step = this.script[Math.min(this.calls.length - 1, this.script.length - 1)];
    if (!step) throw new Error('FakeTransport: empty script');
    const out = step(req);
    if (out instanceof Error) throw out;
    if (out && typeof out === 'object' && 'stopReason' in out) return out as TransportResponse;
    return { parsed: out, raw: JSON.stringify(out), stopReason: 'end_turn', servedBy: req.model, usage: { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 } };
  }
}
