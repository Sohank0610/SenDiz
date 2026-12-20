import { Button } from '@sendiz/ui';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

// The full marketing site ships in Phase 5; this is the entry point to sign in.
export default async function Home() {
  const t = await getTranslations();
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center justify-center gap-6 px-6 text-center">
      <span className="text-sm font-semibold tracking-wide text-primary">{t('brand.name')}</span>
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">{t('brand.tagline')}</h1>
      <div className="flex gap-3">
        <Button asChild size="lg">
          <Link href="/signup">Start free, no card needed</Link>
        </Button>
        <Button asChild size="lg" variant="outline">
          <Link href="/login">{t('auth.signIn')}</Link>
        </Button>
      </div>
    </main>
  );
}
