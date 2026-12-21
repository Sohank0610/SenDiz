import Link from 'next/link';

const TABS = [
  { href: '/app/settings/profile', label: 'Profile' },
  { href: '/app/settings/org', label: 'Organization' },
  { href: '/app/settings/members', label: 'Members' },
  { href: '/app/settings/security', label: 'Security' },
  { href: '/app/settings/notifications', label: 'Notifications' },
  { href: '/app/settings/privacy', label: 'Privacy' },
];

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid max-w-3xl gap-6">
      <h1 className="text-2xl font-bold">Settings</h1>
      <nav className="flex gap-1 overflow-x-auto border-b" aria-label="Settings">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className="whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm hover:border-primary">
            {t.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
