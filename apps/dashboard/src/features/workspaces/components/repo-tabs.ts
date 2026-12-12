import type { V4Key } from '@/lib/i18n/v4';

export type RepoTab = 'rules' | 'tools' | 'drift' | 'sessions' | 'memory' | 'budget' | 'speckit';

export const REPO_TABS: { id: RepoTab; key: V4Key }[] = [
  { id: 'rules', key: 'ws_tab_rules' },
  { id: 'tools', key: 'ws_tab_tools' },
  { id: 'drift', key: 'ws_tab_drift' },
  { id: 'sessions', key: 'ws_tab_sessions' },
  { id: 'memory', key: 'ws_tab_memory' },
  { id: 'budget', key: 'ws_tab_budget' },
  { id: 'speckit', key: 'ws_tab_speckit' },
];
