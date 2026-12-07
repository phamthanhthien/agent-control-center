'use client';

import { Fragment, type ReactNode } from 'react';
import { Icon } from './icon';
import { StatusBadge } from './status-badge';
import { pick, type Text } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { M } from '@/lib/i18n/repo';
import type { RepoStatus } from '@/lib/server/monitor';

type Vars = Record<string, string | number>;

/** Page string from the monitor dictionary with `{x}` placeholders replaced by text. */
export function useM() {
  const lang = useLocale();
  return (k: string, vars: Vars = {}) => {
    const entry: Text | undefined = M[k];
    const s = pick(entry, lang, k);
    return s.replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
  };
}

/** Same as `useM` but placeholders may be replaced by React nodes (bold names, mono spans). */
export function useRich() {
  const lang = useLocale();
  return (k: string, nodes: Record<string, ReactNode>): ReactNode => {
    const s = pick(M[k], lang, k);
    return s.split(/(\{\w+\})/).map((part, i) => {
      const name = /^\{(\w+)\}$/.exec(part)?.[1];
      return <Fragment key={i}>{name && name in nodes ? nodes[name] : part}</Fragment>;
    });
  };
}

export function useAgoText() {
  const m = useM();
  return (iso: string | null | undefined, nowMs: number): string => {
    if (!iso) return '—';
    const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
    if (mins < 1) return m('rel.now');
    if (mins < 60) return m('rel.min', { n: mins });
    if (mins < 1440) return m('rel.hr', { n: Math.round(mins / 60) });
    const days = Math.round(mins / 1440);
    return days === 1 ? m('rel.yesterday') : m('rel.day', { n: days });
  };
}

/** Relative time as text, with the absolute time in the title (mockup `14 min ago`). */
export function Ago({ iso, nowMs, className }: { iso: string | null | undefined; nowMs: number; className?: string }) {
  const ago = useAgoText();
  if (!iso) return <span className={className}>—</span>;
  return (
    <time dateTime={iso} title={new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'} className={className}>
      {ago(iso, nowMs)}
    </time>
  );
}

/** Local `YYYY-MM-DD HH:mm` of an ISO time; rendered in the browser's zone. */
export function Stamp({ iso }: { iso: string | null | undefined }) {
  if (!iso) return <>—</>;
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`}
    </time>
  );
}

export const modeLabel = (contentMode: string) => (contentMode === 'files' ? 'full' : contentMode);
export const MODE_TIP: Record<string, string> = { full: 'mode_full', hybrid: 'mode_hybrid', 'mcp-only': 'mode_mcp' };
export const deliveryLabel = (delivery: string) => (delivery === 'commit' ? 'committed' : delivery);

/** Repo status → StatusBadge (workspaces-drift.html `chip()`; overview uses the same markup). */
export function StatusChip({ status, drift }: { status: RepoStatus; drift: number }) {
  const m = useM();
  if (status === 'drift')
    return (
      <StatusBadge kind="drift" tip="st_drift">
        <Icon n="alert" />
        {m('st.drift')} {drift}
      </StatusBadge>
    );
  if (status === 'synced')
    return (
      <StatusBadge kind="synced" tip="st_synced">
        <Icon n="check" />
        {m('st.synced')}
      </StatusBadge>
    );
  if (status === 'running')
    return (
      <StatusBadge kind="running" tip="st_running">
        <Icon n="loader" className="animate-spin" />
        {m('st.syncing')}
      </StatusBadge>
    );
  if (status === 'error')
    return (
      <StatusBadge kind="error" tip="st_error">
        <Icon n="x" />
        {m('st.error')}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled" tip="st_disabled">
      <Icon n="minus" />
      {m('st.disabled')}
    </StatusBadge>
  );
}

/** [id, letter, chart token, label, output paths] for the builtin adapters (mockup `AD`). Screens show only the enabled ones (`useEnabledAgents`). */
export const ADAPTERS = [
  { id: 'cursor', letter: 'C', chart: 'chart-1', name: 'Cursor', out: '.cursor/rules/acc/*.mdc · .cursor/mcp.json · .cursor/hooks.json' },
  { id: 'kiro', letter: 'K', chart: 'chart-2', name: 'Kiro', out: '.kiro/steering/acc-*.md · .kiro/settings/mcp.json · .kiro/hooks/' },
  { id: 'agents-md', letter: 'A', chart: 'chart-3', name: 'AGENTS.md', out: 'AGENTS.md (overview mode)' },
  { id: 'claude-code', letter: 'CC', chart: 'chart-5', name: 'Claude Code', out: 'CLAUDE.md · .claude/rules/acc-*.md · .claude/settings.json · .mcp.json' },
  { id: 'codex', letter: 'Cx', chart: 'chart-4', name: 'Codex', out: 'AGENTS.md · .codex/config.toml · .codex/hooks.json' },
  { id: 'hermes', letter: 'H', chart: 'chart-3', name: 'Hermes Agent', out: 'reads AGENTS.md · ~/.hermes/config.yaml (MCP, user-level)' },
] as const;

/* Tailwind needs literal class names. */
export const ADAPTER_BADGE: Record<string, string> = {
  'chart-1': 'bg-chart-1/20 text-foreground dark:text-chart-1',
  'chart-2': 'bg-chart-2/20 text-foreground dark:text-chart-2',
  'chart-3': 'bg-chart-3/20 text-foreground dark:text-chart-3',
  'chart-4': 'bg-chart-4/20 text-foreground dark:text-chart-4',
  'chart-5': 'bg-chart-5/20 text-foreground dark:text-chart-5',
};
export const adapterInfo = (id: string) => ADAPTERS.find((a) => a.id === id);
