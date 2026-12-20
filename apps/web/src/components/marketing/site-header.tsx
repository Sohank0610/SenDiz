'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Logo } from '../brand/logo';

const NAV = [
  { href: '/#how', label: 'How it works' },
  { href: '/#features', label: 'Features' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/tools', label: 'Free tools' },
];

/** Fixed, transparent nav that turns dark with blur once the page scrolls. */
export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return (
    <header className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color] duration-500 ${scrolled ? 'border-b border-white/5 bg-void/80 backdrop-blur-md' : 'border-b border-transparent'}`}>
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
        <Logo size="sm" />
        <nav aria-label="Main" className="hidden items-center gap-8 md:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="text-[12px] font-semibold uppercase tracking-[0.2em] text-foreground/75 transition-colors hover:text-primary">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <Link href="/login" className="hidden text-[12px] font-semibold uppercase tracking-[0.2em] text-foreground/75 hover:text-primary sm:inline">Sign in</Link>
          <Link href="/signup" className="whitespace-nowrap rounded-md bg-primary px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.14em] sm:px-4 sm:tracking-[0.18em] text-primary-foreground transition-shadow hover:shadow-[0_0_24px_rgb(0_242_255/0.45)]">Start free</Link>
        </div>
      </div>
    </header>
  );
}
