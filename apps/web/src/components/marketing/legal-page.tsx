import { LEGAL_LAST_UPDATED } from '@/lib/legal';

/** Shared shell for the legal pages, in the marketing design system. */
export function LegalPage({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-12 px-5 pb-24 pt-32 sm:px-8">
      <header className="flex flex-col gap-5">
        <h1 className="font-display-tight text-[clamp(1.35rem,4.6vw,3.6rem)] leading-none">{title}</h1>
        <p className="max-w-2xl text-lg font-light text-foreground/80">{intro}</p>
        <p className="text-xs text-muted-foreground">Last updated {LEGAL_LAST_UPDATED}</p>
      </header>
      <div className="flex flex-col gap-10">{children}</div>
    </div>
  );
}

export function LegalSection({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-xl">{title}</h2>
      <div className="flex flex-col gap-3 text-[15px] leading-relaxed text-foreground/80 [&_a]:text-primary [&_a]:underline [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}
