import type { V4Key } from '@/lib/i18n/v4';
import type { IconName } from '@/components/common/icon-paths';

/**
 * The sidebar: seven destinations. Threads and the Agents chat are tabs of Sessions, Docs sits in the sidebar footer, and
 * pages that only tune one area (memory settings, budget, Spec Kit defaults) are tabs of that area.
 */
export const NAV: { key: V4Key; id: string; href: string; icon: IconName }[] = [
  { key: 'nav_overview', id: 'overview', href: '/', icon: 'home' },
  { key: 'nav_sessions', id: 'sessions', href: '/sessions', icon: 'messages' },
  { key: 'nav_workspaces', id: 'workspaces', href: '/workspaces', icon: 'folder' },
  { key: 'nav_memory', id: 'memory', href: '/memory', icon: 'db' },
  { key: 'nav_library', id: 'library', href: '/library/rules', icon: 'book' },
  { key: 'nav_insights', id: 'insights', href: '/insights', icon: 'activity' },
  { key: 'nav_settings', id: 'settings', href: '/settings/health', icon: 'settings' },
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
      { slug: 'mcp', key: 'lib_mcp_hooks', href: '/library/mcp', icon: 'plug' },
      { slug: 'tools', key: 'lib_tools', href: '/library/tools', icon: 'wrench' },
      { slug: 'archify', key: 'lib_archify', href: '/library/archify', icon: 'gitbranch' },
    ],
  },
  { key: 'lib_g_speckit', items: [{ slug: 'speckit/preset', key: 'lib_speckit', href: '/library/speckit/preset', icon: 'layers' }] },
  { key: 'lib_g_packages', items: [{ slug: 'installed', key: 'lib_packages', href: '/library/installed', icon: 'download' }] },
];
export const SETTINGS_NAV: SubGroup[] = [
  { key: null, items: [{ slug: 'health', key: 'set_health', href: '/settings/health', icon: 'activity' }] },
  {
    key: 'set_g_setup',
    items: [
      { slug: 'ai-tools', key: 'set_ai_tools', href: '/settings/ai-tools', icon: 'plug' },
      { slug: 'machines', key: 'set_machines', href: '/settings/machines', icon: 'laptop' },
      { slug: 'homes', key: 'set_homes', href: '/settings/homes', icon: 'folder' },
    ],
  },
  {
    key: 'set_g_prefs',
    items: [
      { slug: 'display', key: 'set_display', href: '/settings/display', icon: 'monitor' },
      { slug: 'privacy', key: 'set_privacy', href: '/settings/privacy', icon: 'shield' },
    ],
  },
  {
    key: 'set_g_system',
    items: [
      { slug: 'system', key: 'set_system_about', href: '/settings/system', icon: 'file' },
      { slug: 'config-files', key: 'set_config_files', href: '/settings/config-files', icon: 'history' },
    ],
  },
];
/**
 * Sub-pages that are tabs of a sub-nav item instead of items of their own: the item stays lit and the breadcrumb names
 * the tab. Keyed by the path after `/library/` or `/settings/`.
 */
export const SUB_TABS: Record<string, { parent: string; key: V4Key }> = {
  hooks: { parent: 'mcp', key: 'lib_hooks' },
  'speckit/extensions': { parent: 'speckit/preset', key: 'lib_extensions' },
  'speckit/defaults': { parent: 'speckit/preset', key: 'lib_speckit_defaults' },
  'speckit/specs': { parent: 'speckit/preset', key: 'lib_speckit' },
  versions: { parent: 'installed', key: 'lib_versions' },
  trash: { parent: 'installed', key: 'lib_trash' },
  about: { parent: 'system', key: 'set_about' },
  onboarding: { parent: 'health', key: 'set_onboarding' },
};
export type PageTab = { key: V4Key; href: string };
/** Tab rows shared by sibling pages (see `PageTabs`). */
export const TABS = {
  sessions: [
    { key: 'nav_sessions', href: '/sessions' },
    { key: 'page_threads', href: '/threads' },
  ],
  /** Shown only with `experimental.acp` on. */
  liveChat: { key: 'tab_live_chat', href: '/console' },
  insights: [
    { key: 'tab_usage', href: '/insights' },
    { key: 'tab_budget', href: '/insights/budget' },
  ],
  mcp: [
    { key: 'lib_mcp', href: '/library/mcp' },
    { key: 'lib_hooks', href: '/library/hooks' },
  ],
  speckit: [
    { key: 'lib_preset', href: '/library/speckit/preset' },
    { key: 'lib_extensions', href: '/library/speckit/extensions' },
    { key: 'lib_speckit_defaults', href: '/library/speckit/defaults' },
  ],
  packages: [
    { key: 'lib_installed', href: '/library/installed' },
    { key: 'lib_versions', href: '/library/versions' },
    { key: 'lib_trash', href: '/library/trash' },
  ],
  system: [
    { key: 'set_system', href: '/settings/system' },
    { key: 'set_about', href: '/settings/about' },
  ],
} satisfies Record<string, PageTab[] | PageTab>;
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
  if (first === 'insights') {
    return second === 'budget'
      ? { parent: 'insights', trail: [['nav_insights', '/insights']], title: 'tab_budget', titleIsKey: true }
      : { parent: 'insights', trail: [], title: 'nav_insights', titleIsKey: true };
  }
  if (first === 'threads') return { parent: 'sessions', trail: [['nav_sessions', '/sessions']], title: 'page_threads', titleIsKey: true };
  if (first === 'memory') {
    if (second === 'settings') return { parent: 'memory', trail: [['nav_memory', '/memory']], title: 'tab_settings', titleIsKey: true };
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
        trail: [...trail, ['lib_speckit', '/library/speckit/preset']],
        title: fifth,
        titleIsKey: false,
        back: ['back_to_speckit', '/library/speckit/preset'],
      };
    }
    const slug = second === 'speckit' && third ? `speckit/${third}` : (second ?? '');
    return { parent: 'library', trail, title: subTitle(LIBRARY_NAV, slug) ?? 'lib_rules', titleIsKey: true };
  }
  if (first === 'settings') {
    return { parent: 'settings', trail: [['nav_settings', '/settings/health']], title: subTitle(SETTINGS_NAV, second ?? '') ?? 'set_health', titleIsKey: true };
  }
  // Docs live in the sidebar footer, which lights its own link.
  if (first === 'docs') {
    return second
      ? { parent: 'docs', trail: [['nav_docs', '/docs']], title: second, titleIsKey: false }
      : { parent: 'docs', trail: [], title: 'nav_docs', titleIsKey: true };
  }
  if (first === 'search') return { parent: '', trail: [], title: 'page_search', titleIsKey: true };
  if (first === 'console') return { parent: 'sessions', trail: [['nav_sessions', '/sessions']], title: 'tab_live_chat', titleIsKey: true };
  return { parent: '', trail: [], title: first, titleIsKey: false };
}

/** Title of a sub-nav page: its own item, or the tab it is under (see `SUB_TABS`). */
function subTitle(groups: SubGroup[], slug: string): V4Key | undefined {
  return groups.flatMap((g) => g.items).find((i) => i.slug === slug)?.key ?? SUB_TABS[slug]?.key;
}
/** Sessions | Threads, plus Live chat when `experimental.acp` is on. */
export function sessionTabs(acp: boolean): PageTab[] {
  return acp ? [...TABS.sessions, TABS.liveChat] : TABS.sessions;
}
