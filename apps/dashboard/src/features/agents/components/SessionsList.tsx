import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import type { AcpSessionItem } from '@acc/server-client/browser';
import { Ago } from '@/components/common/Ago';
import { MorphIcon } from '@/components/common/MorphIcon';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { isGlobal } from '../lib/start-target';
import { AgentIcon } from './AgentBadge';

const DOT: Record<string, string> = {
  running: 'bg-running',
  waiting_permission: 'bg-drift',
  idle: 'bg-synced',
  error: 'bg-error',
};

/** The sessions column of the Agents page: New session, a filter box, the live and recent sessions, and the archived ones. */
export function SessionsList({
  sessions,
  selected,
  archived,
  nowMs,
}: {
  sessions: AcpSessionItem[];
  selected: string | null;
  archived: boolean;
  nowMs: number;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter(
      (s) =>
        Boolean(s.archivedAt) === archived &&
        (!q || [s.title ?? '', s.repo, s.branch ?? '', s.agent, ...s.participants.map((p) => p.label)].some((text) => text.toLowerCase().includes(q)))
    );
  }, [sessions, query, archived]);
  const archivedCount = sessions.filter((s) => s.archivedAt).length;

  return (
    <aside
      aria-label={t('v.acp_sessions')}
      className="flex min-h-0 w-full shrink-0 flex-col border-b bg-sidebar/40 lg:w-72 lg:border-r lg:border-b-0"
      data-sessions-list
    >
      <div className="space-y-2 border-b p-3">
        <Button className="w-full justify-start" render={<Link to="/console" search={{}} />} nativeButton={false} data-new-session>
          <Icon n="plus" />
          {t('v.acp_new')}
        </Button>
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('d.acp.search')}
          aria-label={t('d.acp.search')}
          className="h-8 text-[13px]"
        />
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2" aria-label={archived ? t('d.acp.archived') : t('v.acp_sessions')}>
        {shown.length === 0 ? <li className="px-2 py-6 text-center text-xs text-muted-foreground">{t('v.acp_none')}</li> : null}
        {shown.map((s) => (
          <li key={s.id} style={{ paddingLeft: `${Math.min(s.depth, 4) * 12}px` }}>
            <Link
              to="/console"
              search={{ session: s.id, ...(archived ? { archived: 1 as const } : {}) }}
              aria-current={s.id === selected ? 'page' : undefined}
              data-session-row={s.id}
              className={cn(
                'block rounded-md border border-transparent px-2 py-1.5 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                s.id === selected && 'border-border bg-accent'
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className={cn('size-2 shrink-0 rounded-full', DOT[s.status] ?? 'bg-disabled')} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={s.title ?? s.id}>
                  {s.title ? <R>{s.title}</R> : s.id}
                </span>
                {s.participants.slice(0, 3).map((p) => (
                  <AgentIcon key={p.agent} agent={p.agent} className="size-3.5 text-muted-foreground" />
                ))}
              </span>
              <span className="mono mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                {isGlobal(s.workspace) ? (
                  <span className="flex items-center gap-1 font-sans">
                    <Icon n="globe" className="size-3" />
                    {t('v.acp_global')}
                  </span>
                ) : (
                  <span className="truncate">
                    <R kind="repo">{s.repo}</R>
                  </span>
                )}
                {s.branch ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="truncate">{s.branch}</span>
                  </>
                ) : null}
                <span className="ml-auto shrink-0 font-sans">
                  <Ago iso={s.lastEventAt} nowMs={nowMs} />
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="border-t p-2">
        <Button
          variant="ghost"
          size="compact"
          className="w-full justify-start text-muted-foreground"
          render={<Link to="/console" search={archived ? {} : { archived: 1 }} />}
          nativeButton={false}
          aria-pressed={archived}
          data-archived-toggle
        >
          <MorphIcon n={archived ? 'history' : 'download'} />
          {archived ? t('d.acp.show_active') : t('d.acp.show_archived', { n: archivedCount })}
        </Button>
      </div>
    </aside>
  );
}
