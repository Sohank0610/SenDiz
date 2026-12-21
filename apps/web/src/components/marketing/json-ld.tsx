import { headers } from 'next/headers';

/** Serialises JSON-LD for an inline script: `<` is escaped so the data can never close the tag. */
export function jsonLdHtml(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** JSON-LD script with the request nonce (strict CSP). */
export async function JsonLd({ data }: { data: unknown }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }} />;
}
