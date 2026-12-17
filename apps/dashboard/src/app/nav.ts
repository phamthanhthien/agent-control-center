import type { IconName } from '@/components/common/icon-paths';
import type { MessageKey } from '@/configs/i18n';

export interface NavItem {
  key: MessageKey;
  id: string;
  href: string;
  icon: IconName;
  /** Shown only while `experimental.acp` is on (the shell's `acp` flag), like apps/web's Agents item. */
  acp?: boolean;
}

/** The sidebar items. */
export const NAV: NavItem[] = [
  { key: 't.nav_overview', id: 'overview', href: '/', icon: 'home' },
  { key: 't.nav_sessions', id: 'sessions', href: '/sessions', icon: 'messages' },
  { key: 't.nav_insights', id: 'insights', href: '/insights', icon: 'activity' },
  { key: 't.nav_workspaces', id: 'workspaces', href: '/workspaces', icon: 'folder' },
  { key: 't.nav_memory', id: 'memory', href: '/memory', icon: 'db' },
  { key: 't.nav_library', id: 'library', href: '/library/rules', icon: 'book' },
  { key: 't.nav_settings', id: 'settings', href: '/settings/health', icon: 'settings' },
  { key: 't.nav_docs', id: 'docs', href: '/docs', icon: 'help' },
  { key: 'v.nav_agents', id: 'agents', href: '/console', icon: 'bot', acp: true },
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
