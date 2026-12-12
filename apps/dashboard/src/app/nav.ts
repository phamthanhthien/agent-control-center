import type { IconName } from '@/components/common/icon-paths';
import type { MessageKey } from '@/configs/i18n';

export interface NavItem {
  key: MessageKey;
  id: string;
  href: string;
  icon: IconName;
  migrated: boolean;
  /** Shown only while `experimental.acp` is on (the shell's `acp` flag), like apps/web's Agents item. */
  acp?: boolean;
}

/** The sidebar of apps/web, item for item. `migrated` items render here; the rest show the "coming soon" page. */
export const NAV: NavItem[] = [
  { key: 't.nav_overview', id: 'overview', href: '/', icon: 'home', migrated: true },
  { key: 't.nav_sessions', id: 'sessions', href: '/sessions', icon: 'messages', migrated: true },
  { key: 't.nav_insights', id: 'insights', href: '/insights', icon: 'activity', migrated: false },
  { key: 't.nav_workspaces', id: 'workspaces', href: '/workspaces', icon: 'folder', migrated: false },
  { key: 't.nav_memory', id: 'memory', href: '/memory', icon: 'db', migrated: false },
  { key: 't.nav_library', id: 'library', href: '/library/rules', icon: 'book', migrated: false },
  { key: 't.nav_settings', id: 'settings', href: '/settings/health', icon: 'settings', migrated: false },
  { key: 't.nav_docs', id: 'docs', href: '/docs', icon: 'help', migrated: false },
  { key: 'v.nav_agents', id: 'agents', href: '/console', icon: 'bot', migrated: true, acp: true },
];

/** The items to list: the Agents item only while ACP is on. */
export function navItems(acp: boolean): NavItem[] {
  return NAV.filter((item) => !item.acp || acp);
}

/** Sidebar item of a pathname: the first path segment decides; `/threads` belongs to Sessions, `/console` to Agents. */
export function navIdOf(pathname: string): string {
  const first = pathname.split('/').filter(Boolean)[0];
  if (!first) return 'overview';
  if (first === 'threads') return 'sessions';
  return NAV.find((item) => item.href.split('/')[1] === first)?.id ?? '';
}
