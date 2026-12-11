import type { IconName } from '@/components/common/icon-paths';
import type { MessageKey } from '@/configs/i18n';

/** The sidebar of apps/web, item for item. `migrated` items render here; the rest show the "coming soon" page. */
export const NAV: { key: MessageKey; id: string; href: string; icon: IconName; migrated: boolean }[] = [
  { key: 't.nav_overview', id: 'overview', href: '/', icon: 'home', migrated: true },
  { key: 't.nav_sessions', id: 'sessions', href: '/sessions', icon: 'messages', migrated: true },
  { key: 't.nav_insights', id: 'insights', href: '/insights', icon: 'activity', migrated: false },
  { key: 't.nav_workspaces', id: 'workspaces', href: '/workspaces', icon: 'folder', migrated: false },
  { key: 't.nav_memory', id: 'memory', href: '/memory', icon: 'db', migrated: false },
  { key: 't.nav_library', id: 'library', href: '/library/rules', icon: 'book', migrated: false },
  { key: 't.nav_settings', id: 'settings', href: '/settings/health', icon: 'settings', migrated: false },
  { key: 't.nav_docs', id: 'docs', href: '/docs', icon: 'help', migrated: false },
];

/** Sidebar item of a pathname: the first path segment decides, `/threads` belongs to Sessions. */
export function navIdOf(pathname: string): string {
  const first = pathname.split('/').filter(Boolean)[0];
  if (!first) return 'overview';
  if (first === 'threads') return 'sessions';
  return NAV.find((item) => item.href.split('/')[1] === first)?.id ?? '';
}
