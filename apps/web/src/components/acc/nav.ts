import type { IconName } from './icon-paths';

/** shell.js NAV, with mockup files mapped to app routes (design-system.md §11). */
export const NAV: [string, [key: string, href: string, icon: IconName][]][] = [
  [
    'monitor',
    [
      ['overview', '/', 'home'],
      ['sessions', '/sessions', 'messages'],
      ['workspaces', '/workspaces', 'folder'],
      ['machines', '/machines', 'laptop'],
      ['activity', '/activity', 'activity'],
    ],
  ],
  [
    'registry',
    [
      ['library', '/library', 'book'],
      ['prompts', '/prompts', 'term'],
      ['agents', '/agents', 'bot'],
      ['versions', '/versions', 'tag'],
    ],
  ],
  [
    'integrate',
    [
      ['targets', '/targets', 'plug'],
      ['mcp', '/mcp', 'server'],
      ['speckit', '/speckit', 'layers'],
      ['workflow', '/workflow', 'zap'],
      ['console', '/console', 'play'],
    ],
  ],
  [
    'system',
    [
      ['search', '/search', 'search'],
      ['settings', '/settings', 'settings'],
      ['onboarding', '/onboarding', 'flag'],
      ['states', '/states', 'info'],
    ],
  ],
];

export type Crumb = [labelKey: string, href: string];

export type RouteMeta = { active: string; parent: string; trail: Crumb[]; title: string; titleIsKey: boolean; back?: [string, string]; redactTitle?: boolean };

/** Resolve the sidebar item, breadcrumb trail and back link for a pathname (shell.js DETAIL). */
export function routeMeta(pathname: string, hash = ''): RouteMeta {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const [first, second, third] = parts;
  if (!first) return { active: 'overview', parent: 'overview', trail: [], title: 'overview', titleIsKey: true };
  if (first === 'sessions' && second) {
    return {
      active: 'session',
      parent: 'sessions',
      trail: [['sessions', '/sessions']],
      title: second,
      titleIsKey: false,
      back: ['back_sessions', '/sessions'],
    };
  }
  if (first === 'workspaces' && second) {
    return {
      active: 'repo',
      parent: 'workspaces',
      trail: [['workspaces', '/workspaces']],
      title: second,
      titleIsKey: false,
      back: ['back_ws', '/workspaces'],
      redactTitle: true,
    };
  }
  if (first === 'workspaces' && hash === '#drift')
    return { active: 'workspaces', parent: 'workspaces', trail: [['workspaces', '/workspaces']], title: 'drift', titleIsKey: true };
  if (first === 'library' && second === 'rules' && third) {
    return {
      active: 'rule',
      parent: 'library',
      trail: [
        ['g_registry', '/library'],
        ['library', '/library'],
      ],
      title: third,
      titleIsKey: false,
      back: ['back_lib', '/library'],
    };
  }
  if (first === 'library' && second === 'skills' && third) {
    return {
      active: 'skill',
      parent: 'library',
      trail: [
        ['g_registry', '/library'],
        ['library', '/library#skills'],
      ],
      title: third,
      titleIsKey: false,
      back: ['back_lib', '/library#skills'],
    };
  }
  return { active: first, parent: first, trail: [], title: first, titleIsKey: true };
}
