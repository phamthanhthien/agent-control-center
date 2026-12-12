import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname } from '@/hooks/useAppRouter';
import { Suspense } from 'react';
import { cn } from '@/lib/utils';
import { useT } from '@/hooks/useT';
import { TabIndicator } from '@/components/common/SectionMotion';
import type { PageTab } from './nav';

/**
 * A tab row that links sibling pages (Sessions | Threads, MCP | Hooks, …). Each tab is its own URL; the row only shows
 * that they belong together. Same `.tab` look as the Memory and Workspace tabs.
 */
export function PageTabs({ tabs, className }: { tabs: PageTab[]; className?: string }) {
  return (
    <Suspense fallback={<TabRow tabs={tabs} active="" className={className} />}>
      <PageTabsRoute tabs={tabs} className={className} />
    </Suspense>
  );
}

function PageTabsRoute({ tabs, className }: { tabs: PageTab[]; className?: string }) {
  return <TabRow tabs={tabs} active={activeTab(tabs, usePathname())} className={className} />;
}

/** The longest tab href that the pathname is, or is under. */
export function activeTab(tabs: PageTab[], pathname: string): string {
  return (
    tabs
      .map((tab) => tab.href)
      .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
      .sort((a, b) => b.length - a.length)[0] ?? ''
  );
}

function TabRow({ tabs, active, className }: { tabs: PageTab[]; active: string; className?: string }) {
  const t = useT();
  return (
    <nav className={cn('mb-5 flex gap-6 border-b', className)} aria-label={t(tabs[0]!.key)}>
      {tabs.map((tab) => (
        <Link key={tab.href} className="tab" data-motion="" href={tab.href} aria-current={tab.href === active ? 'page' : undefined}>
          {t(tab.key)}
          {tab.href === active ? <TabIndicator layoutId={`page-tabs:${tabs[0]!.href}`} /> : null}
        </Link>
      ))}
    </nav>
  );
}
