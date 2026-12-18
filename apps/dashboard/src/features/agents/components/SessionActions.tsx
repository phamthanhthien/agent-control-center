import { useState } from 'react';
import type { AcpSessionItem } from '@acc/server-client/browser';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useV } from '@/hooks/useT';
import { useArchiveSessionsMutation } from '@/services/mutations/acp/useArchiveSessionsMutation';
import { useDeleteSessionsMutation } from '@/services/mutations/acp/useDeleteSessionsMutation';
import { useChildrenCountQuery } from '@/services/queries/console/useChildrenQuery';

const REASON: Record<'live' | 'worktree' | 'unknown', string> = {
  live: 'It is still running. Stop it first.',
  worktree: 'Its worktree is still active or kept. Merge or discard it first.',
  unknown: 'It is not an Agents-page session.',
};

/** Archive, restore and delete. One hook so the header menu (and any list or bulk bar) share the pending state and the message. */
export function useSessionActions(onGone?: (ids: string[]) => void) {
  const archive = useArchiveSessionsMutation();
  const remove = useDeleteSessionsMutation();
  const [note, setNote] = useState('');
  const fail = (error: unknown) => setNote(error instanceof Error ? error.message : 'The request failed');
  const move = (op: 'archive' | 'unarchive') => (ids: string[]) => {
    setNote('');
    archive.mutate({ op, ids }, { onError: fail });
  };
  return {
    pending: archive.isPending || remove.isPending,
    note,
    clearNote: () => setNote(''),
    archive: move('archive'),
    restore: move('unarchive'),
    remove: (ids: string[], withChildren: boolean) => {
      setNote('');
      remove.mutate(
        { ids, withChildren },
        {
          onSuccess: (result) => {
            if (result.refused.length > 0) setNote(result.refused.map((item) => REASON[item.reason]).join(' '));
            if (result.deleted.length > 0) onGone?.(result.deleted);
          },
          onError: fail,
        }
      );
    },
  };
}

/**
 * Asks before sessions are deleted. A running session cannot be deleted: it is named, and the person stops it first. When the
 * sessions have children, the dialog asks whether to delete them too or keep them as top-level sessions.
 */
export function DeleteSessionsDialog({
  sessions,
  open,
  onOpenChange,
  onConfirm,
  busy,
}: {
  sessions: AcpSessionItem[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (withChildren: boolean) => void;
  busy: boolean;
}) {
  const v = useV();
  const [withKids, setWithKids] = useState(false);
  const count = useChildrenCountQuery(
    sessions.map((s) => s.id),
    open
  );
  const kids = count.data ?? 0;
  const live = sessions.filter((s) => s.hosted || s.status === 'running' || s.status === 'idle');
  const deletable = sessions.length - live.length;
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // The choice about children starts unticked every time the dialog opens.
        if (next) setWithKids(false);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{v('acp_del_title', { n: sessions.length })}</AlertDialogTitle>
          <AlertDialogDescription>{v('acp_del_body')}</AlertDialogDescription>
        </AlertDialogHeader>
        {live.length > 0 ? (
          <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground" role="note" data-delete-live>
            {v('acp_del_live', { n: live.length })}
          </p>
        ) : null}
        {kids > 0 ? (
          <Label className="flex items-start gap-2 text-[13px] font-normal">
            <Checkbox checked={withKids} onCheckedChange={(on) => setWithKids(on === true)} data-delete-children />
            <span>{v('acp_del_children', { n: kids })}</span>
          </Label>
        ) : null}
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {v('acp_wt_cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={busy || deletable === 0}
            data-delete-confirm
            onClick={() => {
              onOpenChange(false);
              onConfirm(withKids);
            }}
          >
            {v('acp_del_ok', { n: deletable })}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
