import type { V4Key } from '@/lib/i18n/v4';
import type { IconName } from '@/components/common/icon-paths';

/** The v4 sidebar: five destinations plus Memory and Insights (see docs/design). */
export const NAV: { key: V4Key; id: string; href: string; icon: IconName }[] = [
  { key: 'nav_overview', id: 'overview', href: '/', icon: 'home' },
  { key: 'nav_sessions', id: 'sessions', href: '/sessions', icon: 'messages' },
  { key: 'nav_insights', id: 'insights', href: '/insights', icon: 'activity' },
  { key: 'nav_workspaces', id: 'workspaces', href: '/workspaces', icon: 'folder' },
  { key: 'nav_memory', id: 'memory', href: '/memory', icon: 'db' },
  { key: 'nav_library', id: 'library', href: '/library/rules', icon: 'book' },
  { key: 'nav_settings', id: 'settings', href: '/settings/health', icon: 'settings' },
  { key: 'nav_docs', id: 'docs', href: '/docs', icon: 'help' },
];

export type SubItem = {
  slug: string;
  key: V4Key;
  href: string;
  icon: IconName;
  /** Text shown instead of the translated `key`, for items that come from files (Docs). */
  label?: string;
};
export type SubGroup = { key: V4Key | null; items: SubItem[] };

export const LIBRARY_NAV: SubGroup[] = [
  {
    key: 'lib_g_content',
    items: [
      { slug: 'rules', key: 'lib_rules', href: '/library/rules', icon: 'file' },
      { slug: 'skills', key: 'lib_skills', href: '/library/skills', icon: 'sparkles' },
      { slug: 'prompts', key: 'lib_prompts', href: '/library/prompts', icon: 'term' },
      { slug: 'agents', key: 'lib_agents', href: '/library/agents', icon: 'bot' },
    ],
  },
  {
    key: 'lib_g_wiring',
    items: [
      { slug: 'tools', key: 'lib_tools', href: '/library/tools', icon: 'wrench' },
      { slug: 'mcp', key: 'lib_mcp', href: '/library/mcp', icon: 'plug' },
      { slug: 'hooks', key: 'lib_hooks', href: '/library/hooks', icon: 'zap' },
      { slug: 'archify', key: 'lib_archify', href: '/library/archify', icon: 'gitbranch' },
    ],
  },
  {
    key: 'lib_g_speckit',
    items: [
      { slug: 'speckit/preset', key: 'lib_preset', href: '/library/speckit/preset', icon: 'layers' },
      { slug: 'speckit/extensions', key: 'lib_extensions', href: '/library/speckit/extensions', icon: 'layers' },
    ],
  },
  {
    key: 'lib_g_install',
    items: [
      { slug: 'installed', key: 'lib_installed', href: '/library/installed', icon: 'download' },
      { slug: 'trash', key: 'lib_trash', href: '/library/trash', icon: 'trash' },
    ],
  },
  { key: 'lib_g_release', items: [{ slug: 'versions', key: 'lib_versions', href: '/library/versions', icon: 'tag' }] },
];

export const SETTINGS_NAV: SubGroup[] = [
  { key: null, items: [{ slug: 'health', key: 'set_health', href: '/settings/health', icon: 'activity' }] },
  {
    key: 'set_g_setup',
    items: [
      { slug: 'ai-tools', key: 'set_ai_tools', href: '/settings/ai-tools', icon: 'plug' },
      { slug: 'machines', key: 'set_machines', href: '/settings/machines', icon: 'laptop' },
      { slug: 'onboarding', key: 'set_onboarding', href: '/settings/onboarding', icon: 'flag' },
    ],
  },
  {
    key: 'set_g_prefs',
    items: [
      { slug: 'display', key: 'set_display', href: '/settings/display', icon: 'monitor' },
      { slug: 'privacy', key: 'set_privacy', href: '/settings/privacy', icon: 'shield' },
      { slug: 'memory', key: 'set_memory', href: '/settings/memory', icon: 'db' },
      { slug: 'speckit', key: 'set_speckit_flow', href: '/settings/speckit', icon: 'layers' },
      { slug: 'budget', key: 'set_budget', href: '/settings/budget', icon: 'zap' },
    ],
  },
  {
    key: 'set_g_system',
    items: [
      { slug: 'system', key: 'set_system', href: '/settings/system', icon: 'file' },
      { slug: 'about', key: 'set_about', href: '/settings/about', icon: 'info' },
    ],
  },
];

export type Crumb = [labelKey: V4Key, href: string];

export type RouteMeta = {
  /** Sidebar item id highlighted for this route, or '' for pages that have no sidebar item. */
  parent: string;
  trail: Crumb[];
  title: string;
  titleIsKey: boolean;
  redactTitle?: boolean;
  /** "← Back to …" link of detail pages. */
  back?: [labelKey: V4Key, href: string];
};

/** Sidebar item, breadcrumb trail and title for a pathname. */
export function routeMeta(pathname: string): RouteMeta {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const [first, second, third, fourth, fifth] = parts;
  if (!first) return { parent: 'overview', trail: [], title: 'nav_overview', titleIsKey: true };
  if (first === 'sessions') {
    return second
      ? { parent: 'sessions', trail: [['nav_sessions', '/sessions']], title: second, titleIsKey: false, back: ['back_to_sessions', '/sessions'] }
      : { parent: 'sessions', trail: [], title: 'nav_sessions', titleIsKey: true };
  }
  if (first === 'insights') return { parent: 'insights', trail: [], title: 'nav_insights', titleIsKey: true };
  if (first === 'threads')
    return { parent: 'sessions', trail: [['nav_sessions', '/sessions']], title: 'page_threads', titleIsKey: true, back: ['back_to_sessions', '/sessions'] };
  if (first === 'memory') {
    return second
      ? { parent: 'memory', trail: [['nav_memory', '/memory']], title: second, titleIsKey: false, back: ['back_to_memory', '/memory'] }
      : { parent: 'memory', trail: [], title: 'nav_memory', titleIsKey: true };
  }
  if (first === 'workspaces') {
    return second
      ? { parent: 'workspaces', trail: [['nav_workspaces', '/workspaces']], title: second, titleIsKey: false, redactTitle: true }
      : { parent: 'workspaces', trail: [], title: 'nav_workspaces', titleIsKey: true };
  }
  if (first === 'library') {
    const trail: Crumb[] = [['nav_library', '/library/rules']];
    if ((second === 'rules' || second === 'skills') && third) {
      return {
        parent: 'library',
        trail: [...trail, second === 'rules' ? ['lib_rules', '/library/rules'] : ['lib_skills', '/library/skills']],
        title: third,
        titleIsKey: false,
        back: second === 'rules' ? ['back_to_rules', '/library/rules'] : ['back_to_skills', '/library/skills'],
      };
    }
    if (second === 'speckit' && third === 'specs' && fourth && fifth) {
      return {
        parent: 'library',
        trail: [...trail, ['lib_preset', '/library/speckit/preset']],
        title: fifth,
        titleIsKey: false,
        back: ['back_to_speckit', '/library/speckit/preset'],
      };
    }
    const slug = second === 'speckit' && third ? `speckit/${third}` : second;
    const item = LIBRARY_NAV.flatMap((g) => g.items).find((i) => i.slug === slug);
    return { parent: 'library', trail, title: item?.key ?? 'lib_rules', titleIsKey: true };
  }
  if (first === 'settings') {
    const item = SETTINGS_NAV.flatMap((g) => g.items).find((i) => i.slug === second);
    return { parent: 'settings', trail: [['nav_settings', '/settings/health']], title: item?.key ?? 'set_health', titleIsKey: true };
  }
  if (first === 'docs') {
    return second
      ? { parent: 'docs', trail: [['nav_docs', '/docs']], title: second, titleIsKey: false }
      : { parent: 'docs', trail: [], title: 'nav_docs', titleIsKey: true };
  }
  if (first === 'search') return { parent: '', trail: [], title: 'page_search', titleIsKey: true };
  if (first === 'console') return { parent: 'agents', trail: [], title: 'page_console', titleIsKey: true };
  if (first === 'states') return { parent: '', trail: [], title: 'page_states', titleIsKey: true };
  return { parent: '', trail: [], title: first, titleIsKey: false };
}
