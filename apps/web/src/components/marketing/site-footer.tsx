import Link from 'next/link';
import { TAGLINE } from '../brand/logo';
import { COMPETITORS, TOOLS } from '@/content/marketing';

const LEGAL_LINKS: [string, string][] = [
  ['/privacy', 'Privacy'],
  ['/terms', 'Terms'],
  ['/dpa', 'DPA'],
  ['/subprocessors', 'Sub-processors'],
  ['/grievance', 'Grievance officer'],
  ['/data-deletion', 'Data deletion'],
  ['/security', 'Security'],
];

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-white/5">
      {/* Slow typographic marquee behind the footer. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-6 select-none overflow-hidden opacity-[0.04]">
        <div className="marquee whitespace-nowrap font-display-tight text-[9rem] leading-none">
          <span className="pr-16">{TAGLINE} {TAGLINE} </span>
          <span className="pr-16">{TAGLINE} {TAGLINE} </span>
        </div>
      </div>
      <div className="relative mx-auto grid max-w-7xl gap-10 px-5 py-16 sm:px-8 md:grid-cols-5">
        <div className="flex flex-col gap-3">
          <p className="font-display-tight text-lg">SenDiz</p>
          <p className="text-sm text-muted-foreground">{TAGLINE}</p>
        </div>
        <FooterCol title="Product" links={[['/#features', 'Features'], ['/pricing', 'Pricing'], ['/signup', 'Start free'], ['/login', 'Sign in']]} />
        <FooterCol title="Compare" links={COMPETITORS.map((c) => [`/vs/${c.slug}`, `SenDiz vs ${c.name}`] as [string, string])} />
        <FooterCol title="Free tools" links={TOOLS.map((t) => [`/tools/${t.slug}`, t.name] as [string, string])} />
        <FooterCol title="Legal" links={LEGAL_LINKS} />
      </div>
      <div className="relative mx-auto flex max-w-7xl gap-4 px-5 pb-10 text-xs text-muted-foreground sm:px-8">
        <span>© {new Date().getFullYear()} SenDiz</span>
        {process.env.NEXT_PUBLIC_STATUS_PAGE_URL && (
          <a className="hover:text-foreground" href={process.env.NEXT_PUBLIC_STATUS_PAGE_URL} rel="noopener" target="_blank">
            System status
          </a>
        )}
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-foreground/60">{title}</p>
      <ul className="flex flex-col gap-2 text-sm">
        {links.map(([href, label]) => (
          <li key={href}><Link href={href} className="text-foreground/80 hover:text-primary">{label}</Link></li>
        ))}
      </ul>
    </div>
  );
}
