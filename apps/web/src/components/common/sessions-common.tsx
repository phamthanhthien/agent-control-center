'use client';

import { Fragment, type ReactNode } from 'react';
import { Icon, type IconName } from './icon';
import { StatusBadge, type StatusKind } from './status-badge';
import { pick, type Text } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { S } from '@/lib/i18n/sessions';
import type { RulesSource, SessionStatus } from '@/lib/server/sessions';

type Vars = Record<string, string | number>;

/** Page string from the sessions dictionary with `{x}` placeholders replaced by text (mockup `fmt(L(k))`). */
export function useS() {
  const lang = useLocale();
  return (k: string, vars: Vars = {}) => {
    const entry: Text | undefined = S[k];
    return pick(entry, lang, k).replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
  };
}

/** Same as `useS`, with React nodes (redacted repo names) in the placeholders. */
export function useSRich() {
  const lang = useLocale();
  return (k: string, nodes: Record<string, ReactNode>): ReactNode =>
    pick(S[k], lang, k)
      .split(/(\{\w+\})/)
      .map((part, i) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        return <Fragment key={i}>{name && name in nodes ? nodes[name] : part}</Fragment>;
      });
}

export const TOOLS: Record<string, [label: string, icon: IconName]> = {
  cursor: ['Cursor', 'pointer'],
  kiro: ['Kiro', 'bot'],
  'claude-code': ['Claude Code', 'sparkles'],
  codex: ['Codex', 'term'],
  hermes: ['Hermes Agent', 'bot'],
};

export const toolInfo = (tool: string): [string, IconName] => TOOLS[tool] ?? [tool, 'bot'];

export function ToolCell({ tool }: { tool: string }) {
  const [label, icon] = toolInfo(tool);
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon n={icon} className="text-muted-foreground" />
      {label}
    </span>
  );
}

const ST: Record<SessionStatus, [kind: StatusKind, icon: IconName, tip: string]> = {
  running: ['running', 'loader', 'st_running'],
  idle: ['disabled', 'clock', 'st_disabled'],
  ended: ['synced', 'check', 'st_synced'],
  error: ['error', 'x', 'st_error'],
};

/** Session status → StatusBadge. `prefix` picks the dictionary (`s` list, `d` detail). */
export function StatusChip({ status, prefix = 's' }: { status: SessionStatus; prefix?: 's' | 'd' }) {
  const s = useS();
  const [kind, icon, tip] = ST[status];
  return (
    <StatusBadge kind={kind} tip={tip}>
      <Icon n={icon} className={status === 'running' ? 'pulse' : ''} />
      {s(`${prefix}.st.${status}`)}
    </StatusBadge>
  );
}

const RB: Record<RulesSource, [kind: StatusKind, icon: IconName, key: string, tip: string]> = {
  mcp: ['synced', 'check', 'rules.mcp', 'rules_mcp'],
  mcp_est: ['synced', 'check', 'rules.mcp_est', 'rules_mcp'],
  files: ['disabled', 'file', 'rules.files', 'rules_files'],
  none: ['drift', 'alert', 'rules.none', 'rules_none'],
};

/** `short` shows the compact list label (MCP, In repo, None); the glossary tip still explains the source. */
export function RulesChip({ source, prefix = 's', short = false }: { source: RulesSource; prefix?: 's' | 'd'; short?: boolean }) {
  const s = useS();
  const [kind, icon, key, tip] = RB[source];
  const label = short
    ? `${s(`s.rules.short.${source === 'mcp_est' ? 'mcp' : source}`)}${source === 'mcp_est' ? ' ~' : ''}`
    : s(prefix === 's' ? `s.${key}` : `d.r.${key.replace('rules.', '')}`);
  return (
    <StatusBadge kind={kind} tip={tip}>
      <Icon n={icon} />
      {label}
    </StatusBadge>
  );
}

/** 24m, 1h 04m, 45s (mockup durations). */
export function fmtDur(ms: number): string {
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`;
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** Local clock time of an ISO string. Rendered in the browser's zone, so the server pass is allowed to differ. */
export function Clock({ iso, seconds = false }: { iso: string | null | undefined; seconds?: boolean }) {
  if (!iso) return <>—</>;
  const d = new Date(iso);
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {`${p2(d.getHours())}:${p2(d.getMinutes())}${seconds ? `:${p2(d.getSeconds())}` : ''}`}
    </time>
  );
}

/** "Today 10:48", "Yesterday 15:02", "3 days ago 16:10" (mockup `day()`). `d` is the day offset the server computed. */
export function DayClock({ iso, d, prefix = 's' }: { iso: string; d: number; prefix?: 's' | 'w' }) {
  const s = useS();
  const day = d === 0 ? s(`${prefix}.today`) : d === 1 ? s(`${prefix}.yday`) : s(`${prefix}.dago`, { n: d });
  return (
    <>
      {day} <Clock iso={iso} />
    </>
  );
}
