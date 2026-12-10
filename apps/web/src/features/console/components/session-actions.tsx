'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Label } from '@acc/ui/components/label';
import {
  archiveAgentSessions,
  countSessionChildren,
  deleteAgentSessions,
  unarchiveAgentSessions,
  type ArchiveResult,
} from '@/features/console/server/archive-actions';
import type { AcpSessionItem } from '@/features/console/server/agents';
import { useV } from '@/lib/i18n/use-i18n';

/** Archive, restore and delete, with the confirm dialog delete needs. One hook so the list, the header and the bulk bar share it. */
export function useSessionActions(onGone?: (ids: string[]) => void) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<ArchiveResult | null>(null);
  const run = (action: () => Promise<ArchiveResult>, after?: (r: ArchiveResult) => void) =>
    start(async () => {
      const result = await action();
      setNote(result);
      after?.(result);
      router.refresh();
    });
  return {
    pending,
    note,
    clearNote: () => setNote(null),
    archive: (ids: string[]) => run(() => archiveAgentSessions(ids)),
    restore: (ids: string[]) => run(() => unarchiveAgentSessions(ids)),
    remove: (ids: string[], withChildren: boolean) =>
      run(
        () => deleteAgentSessions({ ids, withChildren }),
        (r) => r.count > 0 && onGone?.(ids)
      ),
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
  const [kids, setKids] = useState(0);
  const [withKids, setWithKids] = useState(false);
  const key = sessions.map((s) => s.id).join(',');
  useEffect(() => {
    if (!open) return;
    let stale = false;
    void countSessionChildren(sessions.map((s) => s.id)).then((result) => {
      if (!stale) setKids(result.count);
    });
    return () => {
      stale = true;
    };
    // `sessions` is summarised by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, key]);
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
