import { useState } from 'react';
import type { TrashRow } from '@acc/server-client/browser';
import { EmptyState } from '@/components/common/EmptyState';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { usePurgeTrashMutation, useRestoreMutation } from '@/services/mutations/library/usePackagesMutations';
import { dayText } from '../lib/packages';
import { useInstallText } from '../hooks/useInstallText';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Installed items that were removed, replaced or updated. Each can be put back for 30 days. */
export function TrashView({ items }: { items: TrashRow[] }) {
  const t = useInstallText();
  const restore = useRestoreMutation();
  const purge = usePurgeTrashMutation();
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const pending = restore.isPending || purge.isPending;

  if (items.length === 0) {
    return (
      <div className="space-y-3">
        {note ? (
          <p role="status" className="text-xs text-muted-foreground" data-testid="trash-note">
            {note.text}
          </p>
        ) : null}
        <EmptyState icon="trash" tone="bg-muted text-muted-foreground" title={t('tr.title')} text={t('tr.empty')} />
      </div>
    );
  }

  return (
    <div className="space-y-3" data-testid="trash-view">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('tr.sub')}</p>
        <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => setConfirmPurge(true)} data-testid="trash-purge">
          {t('tr.purge')}
        </Button>
      </div>
      {note ? (
        <p role={note.ok ? 'status' : 'alert'} className={note.ok ? 'text-xs text-muted-foreground' : 'text-xs text-error'} data-testid="trash-note">
          {note.text}
        </p>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('in.col.item')}</TableHead>
            <TableHead>{t('tr.col.deleted')}</TableHead>
            <TableHead>{t('tr.col.until')}</TableHead>
            <TableHead className="text-right">{t('in.col.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id} data-testid={`trash-row-${item.id}`}>
              <TableCell>
                <div className="flex flex-wrap items-center gap-2">
                  <Tag>{t(`qi.kind.${item.kind}` as const)}</Tag>
                  <span className="mono font-medium">{item.itemId}</span>
                  <span className="text-xs text-muted-foreground">{t(`tr.reason.${item.reason}` as const)}</span>
                </div>
                <p className="mono mt-0.5 text-xs text-muted-foreground">{item.source.label}</p>
              </TableCell>
              <TableCell className="text-xs">{dayText(item.deletedAt)}</TableCell>
              <TableCell className="text-xs">{dayText(item.purgeAfter)}</TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  data-testid={`trash-restore-${item.id}`}
                  onClick={() =>
                    restore.mutate(item.id, {
                      onSuccess: (key) => setNote({ ok: true, text: t('tr.restored', { key }) }),
                      onError: (e) => setNote({ ok: false, text: messageOf(e) }),
                    })
                  }
                >
                  {t('tr.restore')}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <AlertDialog open={confirmPurge} onOpenChange={setConfirmPurge}>
        <AlertDialogContent data-testid="trash-purge-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('tr.purge.title')}</AlertDialogTitle>
            <AlertDialogDescription>{t('tr.purge.body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirmPurge(false)}>
              {t('qi.cancel')}
            </Button>
            <Button
              variant="destructive"
              data-testid="trash-purge-ok"
              onClick={() => {
                setConfirmPurge(false);
                purge.mutate(undefined, {
                  onSuccess: () => setNote({ ok: true, text: t('tr.purged') }),
                  onError: (e) => setNote({ ok: false, text: messageOf(e) }),
                });
              }}
            >
              {t('tr.purge.ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
