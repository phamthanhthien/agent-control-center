import { useMemo, useState } from 'react';
import type { ChangeFile } from '@acc/server-client/browser';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CopyButton } from '@/components/common/CopyButton';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Segmented } from '@/components/common/Segmented';
import { Clock } from '@/components/common/SessionsCommon';
import { editorUrl, filterFiles, type TurnFilter } from '../lib/changes-view';
import { useV } from '@/hooks/useT';
import { useLocalSetting } from '@/hooks/useLocalSetting';
import { useFileDiff, useHistory, type ChangesState } from '../hooks/useChanges';
import { CommitFooter } from './ChangesCommit';
import { FileList } from './ChangesFiles';
import { DiffView, type DiffLayout } from './DiffView';
import { useRevertChangeMutation } from '@/services/mutations/console/useChangeMutations';

const LAYOUT_KEY = 'acc.changes.layout';

function useStoredLayout(): [DiffLayout, (next: DiffLayout) => void] {
  const [saved, save] = useLocalSetting(LAYOUT_KEY, 'unified');
  return [saved === 'split' ? 'split' : 'unified', save as (next: DiffLayout) => void];
}

function Notice({ children, tone = 'muted' }: { children: React.ReactNode; tone?: 'muted' | 'warn' }) {
  return (
    <p
      className={tone === 'warn' ? 'rounded-md border border-drift/30 bg-drift/10 px-2.5 py-1.5 text-xs' : 'text-[11px] text-muted-foreground'}
      role={tone === 'warn' ? 'note' : undefined}
    >
      {children}
    </p>
  );
}

function DiffBody({ sessionId, file, version, layout }: { sessionId: string; file: ChangeFile; version: string; layout: DiffLayout }) {
  const v = useV();
  const [forced, setForced] = useState<string | null>(null);
  const { diff, error, loading } = useFileDiff(sessionId, file.path, version, forced === file.path);
  if (error)
    return (
      <p className="p-3 text-xs text-destructive" role="alert">
        <R>{v('chg_diff_error', { why: error })}</R>
      </p>
    );
  if (!diff || loading) {
    return (
      <div className="space-y-1.5 p-3" aria-busy="true" aria-label={v('chg_diff_loading')}>
        {[70, 90, 55, 80].map((w) => (
          <Skeleton key={w} className="h-3.5" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  }
  if (diff.kind === 'diff') return <DiffView text={diff.text} filePath={file.path} layout={layout} />;
  const text = diff.kind === 'binary' ? v('chg_binary') : diff.kind === 'sensitive' ? v('chg_sensitive') : v('chg_large', { n: diff.lines });
  return (
    <div className="space-y-2 p-3 text-xs text-muted-foreground" data-diff-summary={diff.kind}>
      <p>{text}</p>
      {diff.kind === 'large' || diff.kind === 'sensitive' ? (
        <Button size="compact" variant="outline" onClick={() => setForced(file.path)}>
          {diff.kind === 'large' ? v('chg_load_anyway') : v('chg_show_anyway')}
        </Button>
      ) : null}
    </div>
  );
}

function RevertButton({ sessionId, file, busy, onDone }: { sessionId: string; file: ChangeFile; busy: boolean; onDone: () => void }) {
  const v = useV();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const revert = useRevertChangeMutation();
  const pending = revert.isPending;
  const remove = file.status === 'A';
  return (
    <>
      <Button
        size="compact"
        variant="outline"
        disabled={busy || pending || file.wasDirty}
        title={file.wasDirty ? v('chg_was_dirty_hint') : busy ? v('chg_busy') : undefined}
        onClick={() => setOpen(true)}
        data-change-revert
      >
        <Icon n="history" />
        {v('chg_revert')}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{v('chg_revert_title', { path: file.path })}</AlertDialogTitle>
            <AlertDialogDescription>{v(remove ? 'chg_revert_body_remove' : 'chg_revert_body_restore')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {v('chg_cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => {
                setOpen(false);
                revert.mutate(
                  { sessionId, path: file.path },
                  {
                    onSuccess: (done) => {
                      setNote({ ok: done.ok, text: done.message });
                      if (done.ok) onDone();
                    },
                  }
                );
              }}
              data-change-revert-confirm
            >
              {v('chg_revert_ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {note && !note.ok ? (
        <p className="basis-full text-xs text-destructive" role="alert">
          <R>{note.text}</R>
        </p>
      ) : null}
    </>
  );
}

function HistoryList({ sessionId, active, signal }: { sessionId: string; active: boolean; signal: string }) {
  const v = useV();
  const { commits, error } = useHistory(sessionId, active, signal);
  if (error)
    return (
      <p className="p-3 text-xs text-destructive" role="alert">
        <R>{error}</R>
      </p>
    );
  if (!commits) return <p className="p-3 text-xs text-muted-foreground">{v('chg_hist_loading')}</p>;
  if (commits.length === 0) return <p className="p-3 text-xs text-muted-foreground">{v('chg_hist_empty')}</p>;
  return (
    <ul className="divide-y" aria-label={v('chg_hist_aria')}>
      {commits.map((commit) => (
        <li key={commit.sha} className="px-3 py-2 text-xs" data-change-commit-row={commit.short}>
          <p className="text-[13px] font-medium break-words">{commit.subject}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted-foreground">
            <span className="mono">{commit.short}</span>
            <span>{commit.author}</span>
            <Clock iso={commit.at} />
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * The right-hand panel of the Agents page: what the session changed in its folder, read from git. Files with their turns and
 * counts, a diff of the picked file, per-file actions, a commit box, and the commits made since the base.
 */
export function ChangesPanel({ sessionId, changes, signal, onClose }: { sessionId: string; changes: ChangesState; signal: string; onClose: () => void }) {
  const v = useV();
  const { data, error, loading, refresh } = changes;
  const [tab, setTab] = useState('files');
  const [filter, setFilter] = useState<TurnFilter>('all');
  const [layout, setLayout] = useStoredLayout();
  const [picked, setPicked] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  const visible = useMemo(() => (data ? filterFiles(data.files, filter, data.turns) : []), [data, filter]);
  const selected = visible.find((file) => file.path === picked) ?? visible[0] ?? null;
  const commitPaths = useMemo(() => (data ? data.files.filter((file) => checked.has(file.path)).map((file) => file.path) : []), [data, checked]);
  const allChecked = visible.length > 0 && visible.every((file) => checked.has(file.path));

  const openUrl = selected && data ? editorUrl(data.editor, data.root, selected.path) : null;
  const sha = data?.base ?? '';

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-card" aria-label={v('chg_title')} data-changes-panel>
      <Tabs value={tab} onValueChange={(next) => setTab(String(next))} className="min-h-0 flex-1 gap-0">
        <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <h2 className="text-[13px] font-semibold">{v('chg_title')}</h2>
          <TabsList className="ml-1">
            <TabsTrigger value="files" className="px-2.5 text-xs">
              {v('chg_tab_files')}
            </TabsTrigger>
            <TabsTrigger value="history" className="px-2.5 text-xs">
              {v('chg_tab_history')}
            </TabsTrigger>
          </TabsList>
          <Button className="ml-auto" size="icon-xs" variant="ghost" aria-label={v('chg_refresh')} title={v('chg_refresh')} onClick={refresh}>
            <Icon n="refresh" />
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={v('chg_close')} title={v('chg_close')} onClick={onClose}>
            <Icon n="x" />
          </Button>
        </div>

        <TabsContent value="files" className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 space-y-1.5 px-3 pt-2.5 pb-2">
            {data?.baseKind === 'head' ? (
              <Notice tone="warn">{v('chg_base_head')}</Notice>
            ) : data ? (
              <Notice>{v(data.baseKind === 'worktree' ? 'chg_base_worktree' : 'chg_base_start', { sha })}</Notice>
            ) : null}
            {data?.busy ? <Notice>{v('chg_busy')}</Notice> : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                value={filter}
                onValueChange={(next) => setFilter(next as TurnFilter)}
                aria-label={v('chg_filter_aria')}
                options={[
                  { value: 'all', label: v('chg_filter_all') },
                  { value: 'last', label: v('chg_filter_last') },
                ]}
              />
              {visible.length > 1 ? (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                  <Checkbox
                    checked={allChecked}
                    onCheckedChange={(on) =>
                      setChecked((old) => {
                        const next = new Set(old);
                        for (const file of visible) {
                          if (on === true) next.add(file.path);
                          else next.delete(file.path);
                        }
                        return next;
                      })
                    }
                    aria-label={v('chg_pick_all')}
                  />
                  {v('chg_pick_all')}
                </label>
              ) : null}
            </div>
          </div>

          {loading ? (
            <div className="space-y-2 px-3 py-2" aria-busy="true" aria-label={v('chg_loading')}>
              {[1, 2, 3].map((n) => (
                <Skeleton key={n} className="h-9" />
              ))}
            </div>
          ) : error && !data ? (
            <div className="space-y-2 px-3 py-2 text-xs" role="alert">
              <p className="text-destructive">
                <R>{v('chg_error', { why: error })}</R>
              </p>
              <Button size="compact" variant="outline" onClick={refresh}>
                {v('chg_retry')}
              </Button>
            </div>
          ) : visible.length === 0 ? (
            <p className="px-3 py-4 text-xs text-muted-foreground" data-changes-empty>
              {v(filter === 'last' && data && data.files.length > 0 ? 'chg_empty_last' : 'chg_empty')}
            </p>
          ) : (
            <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
              <ResizablePanel id="chg-list" defaultSize="38%" minSize="15%">
                <div className="h-full overflow-y-auto px-2 pb-2">
                  <FileList
                    files={visible}
                    selectedPath={selected?.path ?? null}
                    checked={checked}
                    onSelect={setPicked}
                    onCheck={(path, on) =>
                      setChecked((old) => {
                        const next = new Set(old);
                        if (on) next.add(path);
                        else next.delete(path);
                        return next;
                      })
                    }
                  />
                </div>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel id="chg-diff" defaultSize="62%" minSize="20%">
                {selected ? (
                  <div className="flex h-full min-h-0 flex-col" data-changes-diff={selected.path}>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-1.5">
                      <span className="mono min-w-0 basis-full truncate text-xs" title={selected.path}>
                        {selected.path}
                      </span>
                      <Segmented
                        value={layout}
                        onValueChange={(next) => setLayout(next as DiffLayout)}
                        aria-label={v('chg_view_aria')}
                        options={[
                          { value: 'unified', label: v('chg_view_unified') },
                          { value: 'split', label: v('chg_view_split') },
                        ]}
                      />
                      {openUrl ? (
                        <Button size="compact" variant="outline" render={<a href={openUrl} />} nativeButton={false} data-change-open>
                          <Icon n="ext" />
                          {v('chg_open_editor')}
                        </Button>
                      ) : null}
                      <CopyButton text={selected.path} />
                      <RevertButton sessionId={sessionId} file={selected} busy={Boolean(data?.busy)} onDone={refresh} />
                    </div>
                    <div className="min-h-0 flex-1 overflow-auto">
                      <DiffBody
                        sessionId={sessionId}
                        file={selected}
                        version={`${signal}:${selected.status}:${selected.added}:${selected.removed}`}
                        layout={layout}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="p-3 text-xs text-muted-foreground">{v('chg_no_file')}</p>
                )}
              </ResizablePanel>
            </ResizablePanelGroup>
          )}

          <CommitFooter
            sessionId={sessionId}
            paths={commitPaths}
            busy={Boolean(data?.busy)}
            onDone={() => {
              setChecked(new Set());
              refresh();
            }}
          />
        </TabsContent>

        <TabsContent value="history" className="min-h-0 flex-1 overflow-y-auto">
          <HistoryList sessionId={sessionId} active={tab === 'history'} signal={signal} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
