import type { V4Key } from '@/lib/dict/v4';

export type RepoTab = 'rules' | 'tools' | 'drift' | 'sessions' | 'speckit';

export const REPO_TABS: { id: RepoTab; key: V4Key }[] = [
  { id: 'rules', key: 'ws_tab_rules' },
  { id: 'tools', key: 'ws_tab_tools' },
  { id: 'drift', key: 'ws_tab_drift' },
  { id: 'sessions', key: 'ws_tab_sessions' },
  { id: 'speckit', key: 'ws_tab_speckit' },
];
