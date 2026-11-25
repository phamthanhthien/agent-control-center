import Link from 'next/link';

const links = [
  ['/integrations', 'Overview'],
  ['/integrations/targets', 'Targets'],
  ['/integrations/mcp', 'MCP and hooks'],
  ['/integrations/speckit', 'Spec Kit'],
  ['/integrations/workflow', 'Workflow'],
  ['/integrations/console', 'Agent console'],
] as const;

export default function IntegrationsLayout({ children }: { children: React.ReactNode }) {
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
