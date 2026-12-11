import type { IconName } from '@/components/common/icon-paths';
import type { MessageKey } from '@/configs/i18n';

export interface LibraryNavItem {
  id: string;
  key: MessageKey;
  icon: IconName;
  /** Migrated pages have a route here; the others open the legacy placeholder. */
  href: string;
  migrated: boolean;
}

/** The sections of apps/web Library, in its order. */
export const LIBRARY_NAV: LibraryNavItem[] = [
  { id: 'rules', key: 'd.lib.nav.rules', icon: 'file', href: '/library/rules', migrated: true },
  { id: 'skills', key: 'd.lib.nav.skills', icon: 'sparkles', href: '/library/skills', migrated: true },
  { id: 'prompts', key: 'd.lib.nav.prompts', icon: 'term', href: '/library/prompts', migrated: true },
  { id: 'agents', key: 'd.lib.nav.agents', icon: 'bot', href: '/library/agents', migrated: true },
  { id: 'tools', key: 'd.lib.nav.tools', icon: 'wrench', href: '/library/tools', migrated: true },
  { id: 'mcp', key: 'd.lib.nav.mcp', icon: 'plug', href: '/library/mcp', migrated: true },
  { id: 'hooks', key: 'd.lib.nav.hooks', icon: 'zap', href: '/library/hooks', migrated: false },
  { id: 'archify', key: 'd.lib.nav.archify', icon: 'gitbranch', href: '/library/archify', migrated: false },
  { id: 'speckit', key: 'd.lib.nav.speckit', icon: 'layers', href: '/library/speckit/preset', migrated: false },
  { id: 'installed', key: 'd.lib.nav.installed', icon: 'download', href: '/library/installed', migrated: false },
  { id: 'trash', key: 'd.lib.nav.trash', icon: 'trash', href: '/library/trash', migrated: false },
  { id: 'versions', key: 'd.lib.nav.versions', icon: 'tag', href: '/library/versions', migrated: false },
];

/** Section of a pathname under /library. */
export function libraryIdOf(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  return parts[0] === 'library' ? (parts[1] ?? 'rules') : '';
}
