'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { Badge } from '@acc/ui/components/badge';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@acc/ui/components/dropdown-menu';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@acc/ui/components/radio-group';
import { CopyButton } from '@/components/common/copy-button';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import {
  discardOrphanWorktree,
  discardSessionWorktree,
  keepSessionWorktree,
  mergeSessionWorktree,
  readWorktreeInfo,
  type WorktreeInfo,
} from '@/features/console/server/actions';
import type { CleanupItem, OrphanWorktree, WorktreeSummary } from '@/features/console/server/agents';
import { useV } from '@/lib/i18n/use-i18n';
import type { V4Key } from '@/lib/i18n/v4';

export type WorkspaceMode = 'current' | 'worktree';

const STATE_KEY: Record<WorktreeSummary['state'], V4Key> = {
  active: 'acp_wt_state_active',
  merged: 'acp_wt_state_merged',
  discarded: 'acp_wt_state_discarded',
  kept: 'acp_wt_state_kept',
};

/** The Workspace choice of the new-session form: the current checkout, or a new worktree with a branch name and a base. */
export function WorkspaceChoice({
  mode,
  onMode,
  branch,
  onBranch,
  base,
  onBase,
  busyRepo,
}: {
  mode: WorkspaceMode;
  onMode: (mode: WorkspaceMode) => void;
  branch: string;
  onBranch: (value: string) => void;
  base: string;
  onBase: (value: string) => void;
  busyRepo: boolean;
}) {
  const v = useV();
  const option = (value: WorkspaceMode, label: V4Key, hint: V4Key) => (
    <Label
      htmlFor={`acp-wm-${value}`}
      className="flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 has-[[data-checked]]:border-primary/50 has-[[data-checked]]:bg-primary/5"
    >
      <RadioGroupItem id={`acp-wm-${value}`} value={value} className="mt-0.5" />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{v(label)}</span>
        <span className="block text-xs font-normal text-muted-foreground">{v(hint)}</span>
      </span>
    </Label>
  );
  return (
    <div data-acp-workspace-choice>
      <p className="lbl mb-1.5" id="acp-wm-l">
        {v('acp_ws_mode')}
      </p>
      <RadioGroup value={mode} onValueChange={(value) => onMode(value as WorkspaceMode)} aria-labelledby="acp-wm-l">
        {option('current', 'acp_ws_current', 'acp_ws_current_hint')}
        {option('worktree', 'acp_ws_worktree', 'acp_ws_worktree_hint')}
      </RadioGroup>
      {busyRepo ? <p className="mt-1.5 text-xs text-muted-foreground">{v('acp_ws_busy')}</p> : null}
      {mode === 'worktree' ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="acp-wt-branch" className="lbl mb-1.5 block">
              {v('acp_wt_branch')}
            </Label>
            <Input id="acp-wt-branch" className="mono" value={branch} onChange={(e) => onBranch(e.target.value)} spellCheck={false} />
          </div>
          <div>
            <Label htmlFor="acp-wt-base" className="lbl mb-1.5 block">
              {v('acp_wt_base')}
            </Label>
            <Input
              id="acp-wt-base"
              className="mono"
              value={base}
              placeholder={v('acp_wt_base_ph')}
              onChange={(e) => onBase(e.target.value)}
              spellCheck={false}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Branch badge and worktree folder (with a copy button), for the session header. */
export function WorktreeBadges({ worktree }: { worktree: WorktreeSummary }) {
  const v = useV();
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-acp-worktree={worktree.state}>
      <Badge variant="tagOn" className="mono">
        <Icon n="gitbranch" />
        <R>{worktree.branch ?? worktree.baseSha.slice(0, 7)}</R>
      </Badge>
      <Badge variant="tag">{v(STATE_KEY[worktree.state])}</Badge>
      <span className="inline-flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground" title={v('acp_wt_path')}>
        <span className="mono min-w-0 truncate">
          <R>{worktree.path}</R>
        </span>
        <CopyButton text={worktree.path} />
      </span>
    </div>
  );
}

function infoLine(info: WorktreeInfo, v: ReturnType<typeof useV>): string {
  if (!info.exists) return v('acp_wt_gone');
  return [
    info.dirty ? v('acp_wt_dirty', { n: info.changed.length }) : v('acp_wt_clean'),
    info.ahead ? v('acp_wt_ahead', { n: info.ahead }) : '',
    info.behind ? v('acp_wt_behind', { n: info.behind }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Dirty and ahead/behind of a worktree, read when the component shows and again when `tick` changes. */
export function useWorktreeInfo(sessionId: string | null, tick: unknown): WorktreeInfo | null {
  const [info, setInfo] = useState<{ id: string; value: WorktreeInfo | null } | null>(null);
  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    void readWorktreeInfo(sessionId)
      .catch(() => null)
      .then((value) => {
        if (live) setInfo({ id: sessionId, value });
      });
    return () => {
      live = false;
    };
  }, [sessionId, tick]);
  return info?.id === sessionId ? info.value : null;
}

/**
 * Keep, Merge and Discard for a worktree whose session has ended. Merge stops on a conflict and shows the files; Discard asks first
 * and refuses on uncommitted changes unless the person ticks the box.
 */
export function WorktreeActions({
  sessionId,
  worktree,
  info,
  onDone,
}: {
  sessionId: string;
  worktree: WorktreeSummary;
  info: WorktreeInfo | null;
  onDone: () => void;
}) {
  const v = useV();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<{ ok: boolean; message: string; conflicts?: string[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [discardChanges, setDiscardChanges] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const closed = worktree.state === 'merged' || worktree.state === 'discarded';

  const act = (action: () => Promise<{ ok: boolean; message: string; conflicts?: string[] }>, after?: () => void) => {
    setNote(null);
    start(async () => {
      const result = await action();
      setNote(result);
      if (result.ok) after?.();
      onDone();
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col items-end gap-1">
      {closed ? null : (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="compact" variant="secondary" disabled={pending} data-acp-worktree-menu />}>
              <Icon n="gitbranch" />
              {v('acp_wt_actions')}
              <Icon n="chevd" />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onClick={() => act(() => keepSessionWorktree(sessionId))}>{v('acp_wt_keep')}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => act(() => mergeSessionWorktree(sessionId))}>{v('acp_wt_merge')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                {v('acp_wt_discard')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {info ? <span className="text-xs text-muted-foreground">{infoLine(info, v)}</span> : null}
        </>
      )}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{v('acp_wt_discard_title')}</AlertDialogTitle>
            <AlertDialogDescription>{v('acp_wt_discard_body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            {info?.dirty ? (
              <p className="mono max-h-24 overflow-y-auto rounded-md bg-muted px-2.5 py-1.5 text-xs">
                {info.changed.map((file) => (
                  <span key={file} className="block truncate">
                    <R>{file}</R>
                  </span>
                ))}
              </p>
            ) : null}
            <Label htmlFor="acp-wt-dirty" className="flex items-center gap-2 text-[13px] font-normal">
              <Checkbox id="acp-wt-dirty" checked={discardChanges} onCheckedChange={(on) => setDiscardChanges(on === true)} />
              {v('acp_wt_discard_dirty')}
            </Label>
            <Label htmlFor="acp-wt-delbranch" className="flex items-center gap-2 text-[13px] font-normal">
              <Checkbox id="acp-wt-delbranch" checked={deleteBranch} onCheckedChange={(on) => setDeleteBranch(on === true)} />
              {v('acp_wt_discard_branch')}
            </Label>
          </div>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {v('acp_wt_cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => {
                setConfirm(false);
                act(
                  () => discardSessionWorktree({ sessionId, discardChanges, deleteBranch }),
                  () => {
                    setDiscardChanges(false);
                    setDeleteBranch(false);
                  }
                );
              }}
            >
              {v('acp_wt_discard_ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {note ? (
        <div className={`max-w-xs text-right text-xs ${note.ok ? 'text-muted-foreground' : 'text-destructive'}`} role={note.ok ? 'status' : 'alert'}>
          <p>{note.conflicts?.length ? v('acp_wt_conflicts') : note.message}</p>
          {note.conflicts?.length ? (
            <ul className="mono mt-1 text-left">
              {note.conflicts.map((file) => (
                <li key={file} className="truncate">
                  <R>{file}</R>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CleanupRow({ item, open }: { item: CleanupItem; open: boolean }) {
  const v = useV();
  const info = useWorktreeInfo(open ? item.sessionId : null, item.state);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs" data-cleanup={item.sessionId}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium">
          <R>{item.title ?? item.sessionId}</R>
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
          <Badge variant="tagOn" className="mono">
            <Icon n="gitbranch" />
            <R>{item.branch ?? item.baseSha.slice(0, 7)}</R>
          </Badge>
          <Badge variant="tag">{v(STATE_KEY[item.state])}</Badge>
          <span>{item.hosted ? v('acp_wt_running') : info ? infoLine(info, v) : ''}</span>
        </p>
      </div>
      <Link href={`/console?session=${encodeURIComponent(item.sessionId)}`} className="shrink-0 text-primary hover:underline">
        {v('acp_wt_open')}
      </Link>
    </li>
  );
}

function OrphanRow({ item }: { item: OrphanWorktree }) {
  const v = useV();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [force, setForce] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs" data-orphan={item.path}>
      <div className="min-w-0 flex-1">
        <p className="mono truncate text-[13px]">
          <R>{item.path}</R>
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
          {item.branch ? (
            <Badge variant="tagOn" className="mono">
              <Icon n="gitbranch" />
              <R>{item.branch}</R>
            </Badge>
          ) : null}
          <span>{v('acp_wt_orphans')}</span>
        </p>
        <Label htmlFor={`orphan-force-${item.path}`} className="mt-1 flex items-center gap-2 text-xs font-normal">
          <Checkbox id={`orphan-force-${item.path}`} checked={force} onCheckedChange={(on) => setForce(on === true)} />
          {v('acp_wt_orphan_force')}
        </Label>
        {note ? (
          <p className="mt-1 text-destructive" role="alert">
            {note}
          </p>
        ) : null}
      </div>
      <Button
        variant="outline"
        size="compact"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await discardOrphanWorktree({ workspace: item.workspace, path: item.path, discardChanges: force });
            setNote(result.ok ? null : result.message);
            if (result.ok) router.refresh();
          })
        }
      >
        {v('acp_wt_orphan_remove')}
      </Button>
    </li>
  );
}

/** Ended sessions that still own a worktree, with their dirty and ahead/behind state. Nothing is removed from here by itself. */
export function CleanupDialog({
  items,
  orphans = [],
  trigger,
}: {
  items: CleanupItem[];
  orphans?: OrphanWorktree[];
  trigger: (open: () => void) => ReactNode;
}) {
  const v = useV();
  const [open, setOpen] = useState(false);
  return (
    <>
      {trigger(() => setOpen(true))}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{v('acp_wt_cleanup_title')}</DialogTitle>
            <DialogDescription>{v('acp_wt_cleanup_hint')}</DialogDescription>
          </DialogHeader>
          {items.length === 0 && orphans.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">{v('acp_wt_cleanup_none')}</p>
          ) : (
            <ul className="max-h-[50vh] space-y-2 overflow-y-auto">
              {items.map((item) => (
                <CleanupRow key={item.sessionId} item={item} open={open} />
              ))}
              {orphans.map((item) => (
                <OrphanRow key={item.path} item={item} />
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
