import Link from 'next/link';

const links = [
  ['/registry', 'Library'],
  ['/registry/prompts', 'Prompts'],
  ['/registry/agents', 'Agents'],
  ['/registry/versions', 'Versions'],
] as const;

export default function RegistryLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <nav className="flex gap-3 border-b px-6 py-3 text-sm">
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
