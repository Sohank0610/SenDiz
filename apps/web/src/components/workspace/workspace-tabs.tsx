'use client';
import { cn } from '@sendiz/ui';
import { BarChart3, CalendarDays, Images, ListChecks, PenSquare, Settings } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function WorkspaceTabs({ slug, canManage }: { slug: string; canManage: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const base = `/app/w/${slug}`;
  const tabs = [
    { href: `${base}/calendar`, label: 'Calendar', icon: CalendarDays },
    { href: `${base}/compose`, label: 'Compose', icon: PenSquare },
    { href: `${base}/queue`, label: 'Queue', icon: ListChecks },
    { href: `${base}/library`, label: 'Library', icon: Images },
    { href: `${base}/analytics`, label: 'Analytics', icon: BarChart3 },
    ...(canManage ? [{ href: `${base}/settings`, label: 'Settings', icon: Settings }] : []),
  ];
  // Keyboard shortcut (B10): N = new post.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') router.push(`${base}/compose`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [base, router]);
  return (
    <nav className="flex gap-1 overflow-x-auto border-b" aria-label="Workspace">
      {tabs.map((t) => {
        const active = path === t.href || path.startsWith(`${t.href}/`);
        return (
          <Link key={t.href} href={t.href} aria-current={active ? 'page' : undefined} className={cn('flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm', active ? 'border-primary font-medium text-primary' : 'border-transparent hover:border-muted-foreground/40')}>
            <t.icon className="size-4" /> {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
