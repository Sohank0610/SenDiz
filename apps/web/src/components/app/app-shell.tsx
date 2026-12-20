import { Bell, Building2, LayoutGrid, Settings, Gauge } from 'lucide-react';
import Link from 'next/link';
import { Logo } from '../brand/logo';
import type { SessionUser } from '@/lib/auth';
import type { MyOrg, MyWorkspace } from '@/lib/tenancy';
import { OrgSwitcher } from './org-switcher';
import { SignOutButton } from './sign-out-button';

export function AppShell({
  user,
  orgs,
  currentOrg,
  workspaces,
  unread = 0,
  children,
}: {
  unread?: number;
  user: SessionUser;
  orgs: MyOrg[];
  currentOrg: MyOrg;
  workspaces: MyWorkspace[];
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="glass sticky top-0 z-20 border-x-0 border-t-0 md:h-dvh md:w-64 md:shrink-0 md:overflow-y-auto md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-2 p-4">
          <Logo href="/app" size="sm" />
          <span className="md:hidden"><SignOutButton compact /></span>
        </div>
        <div className="px-4 pb-3">
          <OrgSwitcher orgs={orgs.map((o) => ({ id: o.id, name: o.name }))} currentId={currentOrg.id} />
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-3 md:flex-col md:overflow-visible" aria-label="Main">
          <Link href="/app" className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:bg-white/5 hover:text-primary">
            <LayoutGrid className="size-4" /> Workspaces
          </Link>
          {workspaces.map((w) => (
            <Link key={w.id} href={`/app/w/${w.slug}`} className="flex items-center gap-2 truncate rounded-md px-3 py-1.5 text-sm text-foreground/80 transition-colors hover:bg-white/5 hover:text-primary md:pl-10">
              <Building2 className="size-4 md:hidden" /> {w.name}
            </Link>
          ))}
          <Link href="/app/notifications" className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:bg-white/5 hover:text-primary">
            <Bell className="size-4" /> Notifications
            {unread > 0 && <span className="ml-auto rounded-full bg-coral px-1.5 text-xs tracking-normal text-black" aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</span>}
          </Link>
          <Link href="/app/billing" className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:bg-white/5 hover:text-primary">
            <Gauge className="size-4" /> Plan and usage
          </Link>
          <Link href="/app/settings/profile" className="flex items-center gap-2.5 whitespace-nowrap rounded-md px-3 py-2 text-[12px] font-semibold uppercase tracking-[0.2em] text-muted-foreground transition-colors hover:bg-white/5 hover:text-primary">
            <Settings className="size-4" /> Settings
          </Link>
        </nav>
        <div className="hidden border-t p-4 md:block">
          <p className="truncate text-sm font-medium">{user.fullName ?? user.email}</p>
          <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          <div className="mt-3"><SignOutButton /></div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-10">{children}</main>
    </div>
  );
}
