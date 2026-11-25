import Link from 'next/link';

const links = [
  ['/system', 'Overview'],
  ['/system/search', 'Search'],
  ['/system/settings', 'Settings'],
  ['/system/onboarding', 'Onboarding'],
  ['/system/states', 'UI states'],
] as const;

export default function SystemLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <nav className="flex flex-wrap gap-3 border-b px-6 py-3 text-sm">
        {links.map(([href, label]) => (
          <Link key={href} href={href} className="text-muted-foreground hover:text-foreground">
            {label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
