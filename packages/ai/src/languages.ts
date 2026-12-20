/** The 9 supported languages and the script each must be written in. */
export const LANGUAGES = [
  { code: 'en', name: 'English', script: 'Latin' },
  { code: 'hi', name: 'Hindi', script: 'Devanagari' },
  { code: 'hi-Latn', name: 'Hinglish', script: 'Latin' },
  { code: 'mr', name: 'Marathi', script: 'Devanagari' },
  { code: 'ta', name: 'Tamil', script: 'Tamil' },
  { code: 'te', name: 'Telugu', script: 'Telugu' },
  { code: 'bn', name: 'Bengali', script: 'Bengali' },
  { code: 'gu', name: 'Gujarati', script: 'Gujarati' },
  { code: 'kn', name: 'Kannada', script: 'Kannada' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code) as [LanguageCode, ...LanguageCode[]];

export function languageName(code: LanguageCode): string {
  return LANGUAGES.find((l) => l.code === code)!.name;
}

const SCRIPT_RE: Record<string, RegExp> = {
  Latin: /\p{Script=Latin}/gu,
  Devanagari: /\p{Script=Devanagari}/gu,
  Tamil: /\p{Script=Tamil}/gu,
  Telugu: /\p{Script=Telugu}/gu,
  Bengali: /\p{Script=Bengali}/gu,
  Gujarati: /\p{Script=Gujarati}/gu,
  Kannada: /\p{Script=Kannada}/gu,
};
const INDIC = ['Devanagari', 'Tamil', 'Telugu', 'Bengali', 'Gujarati', 'Kannada'];

/** Letters only: drop URLs, hashtags and @mentions, which are Latin in every language. */
function letters(text: string): string {
  return text.replace(/https?:\/\/\S+/g, '').replace(/[#@][\p{L}\p{N}_]+/gu, '');
}

function count(text: string, re: RegExp): number {
  return text.match(re)?.length ?? 0;
}

/**
 * Checks that text is written in the language's script. Indic languages need most letters in
 * their own script (brand names in Latin are fine). Hinglish must be Roman script with no
 * Indic letters. Returns a human-readable problem, or null.
 */
export function scriptProblem(code: LanguageCode, text: string): string | null {
  const lang = LANGUAGES.find((l) => l.code === code)!;
  const t = letters(text);
  const target = count(t, SCRIPT_RE[lang.script]!);
  const indic = INDIC.reduce((n, s) => n + count(t, SCRIPT_RE[s]!), 0);
  const latin = count(t, SCRIPT_RE.Latin!);
  const total = indic + latin;
  if (total === 0) return null;
  if (lang.script === 'Latin') {
    if (indic > 0) return `${lang.name} must be written in Roman (Latin) script only, without ${code === 'hi-Latn' ? 'Devanagari' : 'Indic'} letters.`;
    return null;
  }
  if (target / total < 0.6) return `${lang.name} must be written in ${lang.script} script; most of this text is not.`;
  return null;
}
