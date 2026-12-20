import { Logo, TAGLINE } from './logo';

/** Frame for sign-in, sign-up, onboarding and invite screens: logo, tagline, soft neon blobs, centred content. */
export function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center gap-8 overflow-hidden px-4 py-10">
      <div aria-hidden className="blob -left-40 top-10 size-[28rem] bg-cyan" />
      <div aria-hidden className="blob -right-40 bottom-0 size-[28rem] bg-neon" />
      <div className="flex flex-col items-center gap-3">
        <Logo size="md" />
        <p className="text-xs uppercase tracking-[0.2em] text-muted-foreground">{TAGLINE}</p>
      </div>
      <div className="relative flex w-full justify-center">{children}</div>
    </main>
  );
}
