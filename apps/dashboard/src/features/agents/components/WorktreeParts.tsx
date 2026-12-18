import { useState } from 'react';
import type { WorktreeActionResult, WorktreeInfo } from '@acc/server-client/browser';
import { CopyButton } from '@/components/common/CopyButton';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { useV } from '@/hooks/useT';
import type { V4Key } from '@/lib/i18n/v4';
import { useDiscardWorktreeMutation, useWorktreeActionMutation } from '@/services/mutations/console/useWorktreeMutations';

/*
 * The worktree of a session on the Agents page (apps/web `worktree-parts`): the branch and folder in the header, and Keep, Merge
 * and Discard once the session has ended. Creating a worktree and naming its branch is part of the new-session form (StartPanel).
 */

const STATE_KEY: Record<string, V4Key> = {
  active: 'acp_wt_state_active',
  merged: 'acp_wt_state_merged',
  discarded: 'acp_wt_state_discarded',
  kept: 'acp_wt_state_kept',
};

const stateLabel = (state: string): V4Key => STATE_KEY[state] ?? 'acp_wt_state_active';

/** Branch badge and worktree folder (with a copy button), for the session header. */
export function WorktreeBadges({ worktree }: { worktree: WorktreeInfo }) {
  const v = useV();
  return (
    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-acp-worktree={worktree.state}>
      <Badge variant="tagOn" className="mono">
        <Icon n="gitbranch" />
        <R>{worktree.branch ?? worktree.baseSha.slice(0, 7)}</R>
      </Badge>
      <Badge variant="tag">{v(stateLabel(worktree.state))}</Badge>
      <span className="inline-flex min-w-0 items-center gap-0.5 text-xs text-muted-foreground" title={v('acp_wt_path')}>
        <span className="mono min-w-0 truncate">
          <R>{worktree.path}</R>
        </span>
        <CopyButton text={worktree.path} />
      </span>
    </div>
  );
}

/** "3 uncommitted · 2 ahead" for a worktree, or that its folder is gone. */
function worktreeLine(info: WorktreeInfo, v: ReturnType<typeof useV>): string {
  if (!info.exists) return v('acp_wt_gone');
  return [
    info.dirty ? v('acp_wt_dirty', { n: info.changed.length }) : v('acp_wt_clean'),
    info.ahead ? v('acp_wt_ahead', { n: info.ahead }) : '',
    info.behind ? v('acp_wt_behind', { n: info.behind }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * Keep, Merge and Discard for a worktree whose session has ended. Merge stops on a conflict and shows the files; Discard asks first
 * and refuses on uncommitted changes unless the person ticks the box.
 */
export function WorktreeActions({ sessionId, info }: { sessionId: string; info: WorktreeInfo | null }) {
  const v = useV();
  const act = useWorktreeActionMutation();
  const discard = useDiscardWorktreeMutation();
  const pending = act.isPending || discard.isPending;
  const [note, setNote] = useState<{ ok: boolean; message: string; conflicts?: string[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [discardChanges, setDiscardChanges] = useState(false);
  const [deleteBranch, setDeleteBranch] = useState(false);
  const closed = info?.state === 'merged' || info?.state === 'discarded';

  const show = (result: { ok: boolean; message: string } | WorktreeActionResult) =>
    setNote({ ...result, conflicts: 'conflicts' in result ? result.conflicts : undefined });
  const run = (action: 'keep' | 'merge') => {
    setNote(null);
    act.mutate({ sessionId, action }, { onSuccess: show });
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
              <DropdownMenuItem onClick={() => run('keep')}>{v('acp_wt_keep')}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => run('merge')}>{v('acp_wt_merge')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
                {v('acp_wt_discard')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {info ? <span className="text-xs text-muted-foreground">{worktreeLine(info, v)}</span> : null}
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
                setNote(null);
                discard.mutate(
                  { sessionId, discardChanges, deleteBranch },
                  {
                    onSuccess: (result) => {
                      show(result);
                      if (result.ok) {
                        setDiscardChanges(false);
                        setDeleteBranch(false);
                      }
                    },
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
