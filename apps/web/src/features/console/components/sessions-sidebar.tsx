'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ArchiveIcon, ArchiveRestoreIcon, ListChecksIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { cn } from '@acc/ui/lib/utils';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { Segmented } from '@/components/common/segmented';
import { Clock } from '@/components/common/sessions-common';
import type { AgentsPageData, AcpSessionItem } from '@/features/console/server/agents';
import { useLocalSetting } from '@/lib/local-setting';
import { useV } from '@/lib/i18n/use-i18n';
import { DeleteSessionsDialog, useSessionActions } from './session-actions';
import { CleanupDialog } from './worktree-parts';

const OPEN_KEY = 'acc.console.list';

/** Whether the sessions column is open, remembered per browser. It starts open on the server and takes the saved choice after hydration. */
export function useSessionsColumn(): [boolean, () => void] {
  const [saved, save] = useLocalSetting(OPEN_KEY, '1');
  const open = saved !== '0';
  return [open, () => save(open ? '0' : '1')];
}

/** Alt+Shift+L flips the sessions column (Alt+Shift+C and Alt+Shift+S are the Changes panel and the side chat). */
export function useSessionsColumnShortcut(toggle: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyL') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);
}

const DOT = (s: AcpSessionItem) =>
  `inline-block size-2 shrink-0 rounded-full ${s.status === 'running' ? 'pulse bg-running' : s.status === 'error' ? 'bg-error' : s.status === 'ended' ? 'border border-muted-foreground/50' : 'bg-synced'}`;

function SessionRow({
  s,
  selected,
  picking,
  checked,
  onCheck,
  onArchive,
  onRestore,
  busy,
}: {
  s: AcpSessionItem;
  selected: boolean;
  picking: boolean;
  checked: boolean;
  onCheck: (on: boolean) => void;
  onArchive: () => void;
  onRestore: () => void;
  busy: boolean;
}) {
  const v = useV();
  const place = s.worktree ? (s.worktree.branch ?? v('acp_wt_open')) : (s.branch ?? v('acp_ws_current'));
  return (
    <li
      className={cn('group/row relative', s.depth > 0 && (s.depth > 1 ? 'ml-8 border-l pl-1.5' : 'ml-4 border-l pl-1.5'))}
      data-session-depth={s.depth}
      data-session-id={s.id}
      data-archived={s.archivedAt ? 'true' : undefined}
    >
      {picking ? (
        <span className="absolute top-2.5 left-1.5 z-10">
          <Checkbox checked={checked} onCheckedChange={(on) => onCheck(on === true)} aria-label={v('acp_select_one', { title: s.title ?? s.id })} />
        </span>
      ) : null}
      <Link
        href={`/console?session=${encodeURIComponent(s.id)}`}
        aria-current={selected ? 'page' : undefined}
        className={cn(
          'block rounded-md border border-transparent py-2 pr-7 text-xs hover:bg-accent aria-[current=page]:border-primary/40 aria-[current=page]:bg-accent',
          picking ? 'pl-7' : 'pl-2.5',
          s.archivedAt && 'opacity-70'
        )}
        title={s.title ?? s.id}
      >
        <span className="flex items-center gap-2">
          <span className={DOT(s)} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.title ?? s.id}</span>
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-1 pl-4 text-muted-foreground" data-session-place>
          <span className="mono min-w-0 shrink truncate">
            <R kind="repo">{s.repo}</R>
          </span>
          <span aria-hidden>·</span>
          <Icon n="gitbranch" className="size-3 shrink-0" />
          <span className="mono min-w-0 flex-1 truncate">{place}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 pl-4 text-muted-foreground">
          <span className="min-w-0 truncate">
            {s.participants.length > 1 ? s.participants.map((p) => p.label).join(' + ') : (s.participants[0]?.label ?? s.agent)}
          </span>
          {s.kind === 'child' ? <Icon n="arrow" className="shrink-0" /> : null}
          <span aria-hidden>·</span>
          <span className="shrink-0">
            <Clock iso={s.lastEventAt} />
          </span>
        </span>
      </Link>
      {!picking ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          aria-label={s.archivedAt ? v('acp_restore') : v('acp_archive')}
          title={s.archivedAt ? v('acp_restore') : v('acp_archive')}
          className="absolute top-1.5 right-1 size-6 opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
          onClick={s.archivedAt ? onRestore : onArchive}
        >
          {s.archivedAt ? <ArchiveRestoreIcon className="size-3.5" /> : <ArchiveIcon className="size-3.5" />}
        </Button>
      ) : null}
    </li>
  );
}

/**
 * The sessions column of the Agents page. It sits where the sub-navigation of Library and Settings sits (same width, same
 * sticky column, same toggle), collapses to a thin rail that keeps New session and the expand button, and offers the Archived
 * filter and select mode with bulk archive and delete.
 */
export function SessionsSidebar({ data, selected, open, onToggle }: { data: AgentsPageData; selected: string | null; open: boolean; onToggle: () => void }) {
  const v = useV();
  const router = useRouter();
  const [wanted, setView] = useState<'active' | 'archived'>('active');
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<AcpSessionItem[] | null>(null);
  const actions = useSessionActions((ids) => {
    if (selected && ids.includes(selected)) router.push('/console');
  });
  const archivedCount = data.sessions.filter((s) => s.archivedAt).length;
  // The Archived filter is only useful while something is archived.
  const view = wanted === 'archived' && archivedCount === 0 ? 'active' : wanted;
  const shown = useMemo(() => data.sessions.filter((s) => (view === 'archived' ? s.archivedAt : !s.archivedAt)), [data.sessions, view]);
  const chosen = data.sessions.filter((s) => picked.has(s.id));
  const cleanupCount = data.cleanup.length + data.orphans.length;
  const leave = () => {
    setPicking(false);
    setPicked(new Set());
  };
  const NewButton = (
    <Button
      variant={selected ? 'secondary' : 'default'}
      className={cn('justify-center', open ? 'w-full' : 'size-9 p-0')}
      render={<Link href="/console" aria-current={selected ? undefined : 'page'} aria-label={v('acp_new')} />}
      nativeButton={false}
      data-acp-new
    >
      <Icon n="plus" />
      {open ? v('acp_new') : null}
    </Button>
  );

  return (
    <aside
      data-slot="subnav"
      data-open={open}
      className={cn(
        'sticky top-0 h-[calc(100svh-3.25rem)] shrink-0 self-start overflow-hidden border-r transition-[width] duration-200 motion-reduce:transition-none',
        open ? 'w-56' : 'w-15'
      )}
      aria-label={v('acp_title')}
      data-acp-sessions-column
    >
      {open ? (
        <div className="flex h-full w-56 flex-col px-3 py-6">
          <h1 className="px-2.5 pb-4 text-[17px] font-semibold whitespace-nowrap">{v('acp_title')}</h1>
          <div className="space-y-2">
            {NewButton}
            <CleanupDialog
              items={data.cleanup}
              orphans={data.orphans}
              trigger={(openDialog) => (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="outline"
                        size="compact"
                        className="w-full justify-center"
                        onClick={openDialog}
                        data-acp-cleanup
                        aria-label={v('acp_wt_cleanup_tip')}
                      />
                    }
                  >
                    <Icon n="gitbranch" />
                    {v('acp_wt_cleanup')}
                    {cleanupCount > 0 ? <span className="text-muted-foreground">({cleanupCount})</span> : null}
                  </TooltipTrigger>
                  <TooltipContent side="right">{v('acp_wt_cleanup_tip')}</TooltipContent>
                </Tooltip>
              )}
            />
          </div>
          <section aria-labelledby="h-list" className="mt-4 flex min-h-0 flex-1 flex-col gap-1.5">
            <div className="flex items-center justify-between gap-1">
              <h2 id="h-list" className="lbl">
                {v('acp_sessions')}
              </h2>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant={picking ? 'secondary' : 'ghost'}
                      size="icon-sm"
                      className="size-6"
                      aria-pressed={picking}
                      aria-label={v('acp_select_mode')}
                      onClick={() => (picking ? leave() : setPicking(true))}
                      data-select-mode
                    />
                  }
                >
                  <ListChecksIcon className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="right">{v('acp_select_mode')}</TooltipContent>
              </Tooltip>
            </div>
            {archivedCount > 0 ? (
              <Segmented
                value={view}
                onValueChange={(next) => setView(next as 'active' | 'archived')}
                aria-label={v('acp_filter')}
                className="flex w-full"
                options={[
                  { value: 'active', label: v('acp_filter_active') },
                  { value: 'archived', label: v('acp_filter_archived', { n: archivedCount }) },
                ]}
              />
            ) : null}
            <div className="-mr-1 min-h-0 flex-1 scrollbar-thin overflow-y-auto pr-1">
              {shown.length === 0 ? (
                <p className="px-1 text-xs text-muted-foreground">{view === 'archived' ? v('acp_none_archived') : v('acp_none')}</p>
              ) : (
                <ul className="space-y-1" aria-label={v('acp_sessions_aria')}>
                  {shown.map((s) => (
                    <SessionRow
                      key={s.id}
                      s={s}
                      selected={s.id === selected}
                      picking={picking}
                      checked={picked.has(s.id)}
                      onCheck={(on) =>
                        setPicked((old) => {
                          const next = new Set(old);
                          if (on) next.add(s.id);
                          else next.delete(s.id);
                          return next;
                        })
                      }
                      onArchive={() => actions.archive([s.id])}
                      onRestore={() => actions.restore([s.id])}
                      busy={actions.pending}
                    />
                  ))}
                </ul>
              )}
            </div>
            {actions.note && (actions.note.kept.length > 0 || !actions.note.ok) ? (
              <p className="rounded-md border border-dashed px-2 py-1.5 text-[11px] text-muted-foreground" role="status" data-archive-note>
                {actions.note.message}
                {actions.note.kept.length > 0 ? ` · ${actions.note.kept[0]!.reason}` : ''}
              </p>
            ) : null}
            {picking ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t pt-2" data-bulk-bar>
                <span className="mr-auto text-xs text-muted-foreground">{v('acp_selected_n', { n: picked.size })}</span>
                {view === 'archived' ? (
                  <Button
                    size="compact"
                    variant="outline"
                    disabled={picked.size === 0 || actions.pending}
                    onClick={() => {
                      actions.restore([...picked]);
                      leave();
                    }}
                  >
                    <ArchiveRestoreIcon className="size-3.5" />
                    {v('acp_restore')}
                  </Button>
                ) : (
                  <Button
                    size="compact"
                    variant="outline"
                    disabled={picked.size === 0 || actions.pending}
                    onClick={() => {
                      actions.archive([...picked]);
                      leave();
                    }}
                  >
                    <ArchiveIcon className="size-3.5" />
                    {v('acp_archive')}
                  </Button>
                )}
                <Button
                  size="compact"
                  variant="destructive"
                  disabled={picked.size === 0 || actions.pending}
                  onClick={() => setConfirm(chosen)}
                  data-bulk-delete
                >
                  <Trash2Icon className="size-3.5" />
                  {v('acp_delete')}
                </Button>
              </div>
            ) : null}
          </section>
        </div>
      ) : (
        <div className="flex h-full w-15 flex-col items-center gap-2 px-3 pt-16">
          <Tooltip>
            <TooltipTrigger render={NewButton} />
            <TooltipContent side="right">{v('acp_new')}</TooltipContent>
          </Tooltip>
          <CleanupDialog
            items={data.cleanup}
            orphans={data.orphans}
            trigger={(openDialog) => (
              <Tooltip>
                <TooltipTrigger
                  render={<Button variant="ghost" size="icon" className="size-9" onClick={openDialog} aria-label={v('acp_wt_cleanup_tip')} data-acp-cleanup />}
                >
                  <Icon n="gitbranch" />
                </TooltipTrigger>
                <TooltipContent side="right">{v('acp_wt_cleanup_tip')}</TooltipContent>
              </Tooltip>
            )}
          />
        </div>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-nav-trigger="sessions"
              className={cn('absolute top-5.5', open ? 'right-4' : 'right-4')}
              aria-label={open ? v('acp_collapse') : v('acp_expand')}
              aria-expanded={open}
              onClick={onToggle}
            />
          }
        >
          {open ? <PanelLeftCloseIcon /> : <PanelLeftOpenIcon />}
        </TooltipTrigger>
        <TooltipContent side="right">{`${open ? v('acp_collapse') : v('acp_expand')} (Alt+Shift+L)`}</TooltipContent>
      </Tooltip>
      <DeleteSessionsDialog
        sessions={confirm ?? []}
        open={confirm !== null}
        onOpenChange={(next) => !next && setConfirm(null)}
        busy={actions.pending}
        onConfirm={(withChildren) => {
          const ids = (confirm ?? []).filter((s) => !s.hosted).map((s) => s.id);
          actions.remove(ids, withChildren);
          leave();
        }}
      />
    </aside>
  );
}
