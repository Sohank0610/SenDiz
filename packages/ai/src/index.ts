import { createHash } from 'node:crypto';

export * from './models';
export * from './languages';
export * from './schemas';
export * from './prompts';
export * from './guardrails';
export * from './client';
export * from './steps';
export * from './page';

/**
 * 24-hour result cache key (spec B6): sha256(input + brand_voice_version + model). The
 * workspace id is included so cached output never crosses tenants.
 */
export function aiCacheKey(parts: { workspaceId: string; task: string; model: string; brandVoiceVersion: number; input: unknown }): string {
  return createHash('sha256')
    .update(JSON.stringify([parts.workspaceId, parts.task, parts.model, parts.brandVoiceVersion, parts.input]))
    .digest('hex');
}
