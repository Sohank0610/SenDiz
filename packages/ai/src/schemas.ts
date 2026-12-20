/** Output schemas (spec B6). These are sent to the API as structured outputs and re-checked here. */
import { z } from 'zod';
import { LANGUAGE_CODES } from './languages';

export const BrandVoiceSchema = z.object({
  tone: z.string(),
  emoji_level: z.number().int().min(0).max(3),
  hashtag_style: z.string(),
  avoid_words: z.array(z.string()),
  cta_style: z.string(),
  summary: z.string(),
});
export type BrandVoiceProfile = z.infer<typeof BrandVoiceSchema>;

export const CaptionsSchema = z.object({
  variants: z.array(z.object({ text: z.string(), hashtags: z.array(z.string()) })),
});
export type CaptionsOutput = z.infer<typeof CaptionsSchema>;

export const LanguageSchema = z.enum(LANGUAGE_CODES);

export const RepurposeSchema = z.object({
  outputs: z.array(
    z.object({
      channel: z.string(),
      language: LanguageSchema,
      text: z.string(),
      thread: z.array(z.string()).nullable(),
      title: z.string().nullable(),
      hashtags: z.array(z.string()),
      first_comment: z.string().nullable(),
    }),
  ),
});
export type RepurposeOutput = z.infer<typeof RepurposeSchema>;
export type RepurposeVersion = RepurposeOutput['outputs'][number];

export const TranslateSchema = z.object({
  translations: z.array(z.object({ id: z.string(), text: z.string() })),
});
export type TranslateOutput = z.infer<typeof TranslateSchema>;

export const HashtagsSchema = z.object({ hashtags: z.array(z.string()) });
export type HashtagsOutput = z.infer<typeof HashtagsSchema>;
