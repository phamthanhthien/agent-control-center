import type { SubnavGroup } from '@/components/common/Subnav';

/** The Settings menu of apps/web, item for item. Pages not migrated yet open the "coming soon" page inside the same menu. */
export const SETTINGS_NAV: SubnavGroup[] = [
  { key: null, items: [{ key: 'v.set_health', href: '/settings/health', icon: 'activity' }] },
  {
    key: 'v.set_g_setup',
    items: [
      { key: 'v.set_ai_tools', href: '/settings/ai-tools', icon: 'plug' },
      { key: 'v.set_machines', href: '/settings/machines', icon: 'laptop' },
      { key: 'v.set_onboarding', href: '/settings/onboarding', icon: 'flag' },
    ],
  },
  {
    key: 'v.set_g_prefs',
    items: [
      { key: 'v.set_display', href: '/settings/display', icon: 'monitor' },
      { key: 'v.set_privacy', href: '/settings/privacy', icon: 'shield' },
      { key: 'd.set.handoff', href: '/settings/handoff', icon: 'gitbranch' },
      { key: 'v.set_memory', href: '/settings/memory', icon: 'db' },
      { key: 'v.set_speckit_flow', href: '/settings/speckit', icon: 'layers' },
      { key: 'v.set_budget', href: '/settings/budget', icon: 'zap' },
    ],
  },
  {
    key: 'v.set_g_system',
    items: [
      { key: 'v.set_system', href: '/settings/system', icon: 'file' },
      { key: 'v.set_about', href: '/settings/about', icon: 'info' },
    ],
  },
];
