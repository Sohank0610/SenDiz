/**
 * Fetch a link's text for repurposing. The caller MUST pass the SSRF-guarded fetch
 * (@sendiz/adapters guardedFetch): private/metadata addresses are refused there. The result is
 * plain text that the model sees only inside <page> tags, as data.
 */
export const PAGE_TEXT_MAX = 12_000;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function htmlToText(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? '';
  const desc = html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? '';
  const body = html
    .replace(/<(script|style|noscript|template|svg|iframe|nav|footer|header)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br|tr|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
  return [title, desc, body].filter(Boolean).join('\n\n').slice(0, PAGE_TEXT_MAX);
}

export async function fetchPageText(guardedFetch: typeof fetch, url: string): Promise<{ url: string; text: string }> {
  const res = await guardedFetch(url, { headers: { accept: 'text/html,text/plain;q=0.9' }, redirect: 'manual' });
  if (!res.ok) throw new Error(`The page returned ${res.status}.`);
  const type = res.headers.get('content-type') ?? '';
  if (!/text\/(html|plain)|application\/xhtml/i.test(type)) throw new Error('That link is not a web page.');
  const body = await res.text();
  return { url, text: type.includes('plain') ? body.slice(0, PAGE_TEXT_MAX) : htmlToText(body) };
}
