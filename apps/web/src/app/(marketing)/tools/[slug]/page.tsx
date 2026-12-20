import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { AiTool, CharacterCounter, PostPreviewer } from '@/components/marketing/tools';
import { TOOLS, type ToolSlug } from '@/content/marketing';

export const dynamicParams = false;
export function generateStaticParams() {
  return TOOLS.map((t) => ({ slug: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const t = TOOLS.find((x) => x.slug === slug);
  if (!t) return {};
  return { title: `Free ${t.name.toLowerCase()}`, description: t.blurb, alternates: { canonical: `/tools/${t.slug}` }, robots: { index: true, follow: true } };
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug as ToolSlug;
  const t = TOOLS.find((x) => x.slug === slug);
  if (!t) notFound();
  const nonce = t.ai ? ((await headers()).get('x-nonce') ?? undefined) : undefined;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10 px-5 pb-24 pt-32 sm:px-8">
      <header className="flex flex-col gap-4">
        <h1 className="font-display-tight text-[clamp(1.35rem,4.6vw,3.4rem)] leading-none">{t.name}</h1>
        <p className="max-w-2xl text-lg font-light text-foreground/80">{t.blurb} Free, no sign-up.</p>
      </header>
      {slug === 'character-counter' ? <CharacterCounter /> : slug === 'post-previewer' ? <PostPreviewer /> : <AiTool tool={slug} siteKey={process.env.TURNSTILE_SITE_KEY} nonce={nonce} />}
    </div>
  );
}
