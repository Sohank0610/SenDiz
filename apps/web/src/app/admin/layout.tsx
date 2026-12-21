import Link from 'next/link';
import { Logo } from '@/components/brand/logo';
import { requireAdmin } from '@/lib/admin';

export const metadata = { title: 'Admin', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin();
  return (
    <div className="min-h-dvh">
      <header className="glass sticky top-0 z-20 border-x-0 border-t-0">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-5">
          <div className="flex items-center gap-4"><Logo href="/admin" size="sm" /><Link href="/admin" className="text-[12px] font-semibold uppercase tracking-[0.2em] text-coral">Admin</Link><Link href="/admin/security" className="text-sm text-muted-foreground hover:text-foreground">Security</Link></div>
          <span className="text-sm text-muted-foreground">{admin.email}</span>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-8">{children}</main>
    </div>
  );
}
