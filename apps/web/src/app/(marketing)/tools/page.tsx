import type { Metadata } from 'next';
import Link from 'next/link';
import { TOOLS } from '@/content/marketing';

export const metadata: Metadata = {
  title: 'Free social media tools',
  description: 'Free caption, Hindi caption and hashtag generators, a post previewer and a character counter for every platform.',
  alternates: { canonical: '/tools' },
  robots: { index: true, follow: true },
};

export default function ToolsIndex() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10 px-5 pb-24 pt-32 sm:px-8">
      <h1 className="font-display-tight text-[clamp(1.35rem,4.6vw,3.6rem)] leading-none">Free tools</h1>
      <ul className="grid gap-4 sm:grid-cols-2">
        {TOOLS.map((t) => (
          <li key={t.slug}>
            <Link href={`/tools/${t.slug}`} className="glass flex h-full flex-col gap-2 rounded-lg p-6 transition-[transform,border-color] duration-500 hover:-translate-y-[5px] hover:border-cyan/60">
              <h2 className="text-sm">{t.name}</h2>
              <p className="text-sm text-muted-foreground">{t.blurb}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
