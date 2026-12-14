import { useEffect, useRef, useState } from 'react';
import type { InstalledRow, UpdateView } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { EmptyState } from '@/components/common/EmptyState';
import { Icon } from '@/components/common/Icon';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tag } from '@/components/ui/tag';
import {
  useApplyUpdateMutation,
  useCheckUpdatesMutation,
  usePlanUpdateMutation,
  useUninstallMutation,
} from '@/services/mutations/library/usePackagesMutations';
import { diffLineKind, scopeIds, whenText } from '../lib/packages';
import { useInstallText } from '../hooks/useInstallText';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What quick install put in the library, where it came from, and whether the source has a newer version. */
export function InstalledView({ rows }: { rows: InstalledRow[] }) {
  const t = useInstallText();
  const check = useCheckUpdatesMutation();
  const plan = usePlanUpdateMutation();
  const uninstall = useUninstallMutation();
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<InstalledRow | null>(null);
  const [update, setUpdate] = useState<UpdateView | null>(null);
  const auto = useRef(false);
  const { mutate: checkNow } = check;

  // Once per visit, ask for what is due (an item is asked at most once a day).
  useEffect(() => {
    if (auto.current || rows.length === 0) return;
    auto.current = true;
    checkNow(false);
  }, [rows.length, checkNow]);

  const runCheck = () => {
    setError(null);
    check.mutate(true, {
      onSuccess: (updates) => setNote(updates > 0 ? t('in.check.some', { n: updates }) : t('in.check.none')),
      onError: (e) => setError(messageOf(e)),
    });
  };

  const openUpdate = (row: InstalledRow) => {
    setError(null);
    plan.mutate(row.key, { onSuccess: setUpdate, onError: (e) => setError(messageOf(e)) });
  };

  if (rows.length === 0) {
    return <EmptyState icon="download" tone="bg-primary/10 text-primary" title={t('in.title')} text={t('in.empty')} />;
  }

  return (
    <div className="space-y-3" data-testid="installed-view">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('in.sub')}</p>
        <Button type="button" variant="secondary" size="sm" disabled={check.isPending} onClick={runCheck} data-testid="installed-check">
          <Icon n={check.isPending ? 'loader' : 'refresh'} className={check.isPending ? 'animate-spin' : undefined} />
          {check.isPending ? t('in.checking') : t('in.check')}
        </Button>
        <Link href="/library/trash" className="text-[13px] text-primary hover:underline">
          {t('in.trashlink')}
        </Link>
      </div>
      {note ? (
        <p role="status" className="text-xs text-muted-foreground" data-testid="installed-note">
          {note}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-error" data-testid="installed-error">
          {error}
        </p>
      ) : null}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('in.col.item')}</TableHead>
            <TableHead>{t('in.col.source')}</TableHead>
            <TableHead>{t('in.col.scope')}</TableHead>
            <TableHead className="text-right">{t('in.col.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const ids = scopeIds(row);
            return (
              <TableRow key={row.key} data-testid={`installed-row-${row.key}`}>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag>{t(`qi.kind.${row.kind}` as const)}</Tag>
                    <span className="mono font-medium">{row.id}</span>
                    {row.check?.updateAvailable ? (
                      <Tag active data-testid={`installed-update-${row.key}`}>
                        {t('in.update')}
                      </Tag>
                    ) : null}
                    {row.modified ? <Tag>{t('in.edited')}</Tag> : null}
                    {row.missing ? <Tag className="text-error">{t('in.missing')}</Tag> : null}
                  </div>
                  {row.description ? <p className="mt-0.5 max-w-md truncate text-xs text-muted-foreground">{row.description}</p> : null}
                </TableCell>
                <TableCell>
                  <p className="mono text-xs">
                    {row.source.label}
                    {row.source.commit ? `@${row.source.commit.slice(0, 7)}` : ''}
                  </p>
                  {row.check ? (
                    <p className="text-xs text-muted-foreground">
                      {row.check.error ? t('in.check.error', { message: row.check.error }) : t('in.checked', { when: whenText(row.check.at) })}
                    </p>
                  ) : null}
                </TableCell>
                <TableCell className="text-xs">
                  {ids ? ids.join(', ') : t('in.scope.global')}
                  {row.loadMode === 'on-demand' ? <span className="text-muted-foreground"> · {t('in.load.demand')}</span> : null}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1.5">
                    {row.check?.updateAvailable ? (
                      <Button type="button" size="sm" disabled={plan.isPending} onClick={() => openUpdate(row)} data-testid={`installed-update-btn-${row.key}`}>
                        {t('in.updatebtn')}
                      </Button>
                    ) : null}
                    <Button type="button" size="sm" variant="secondary" onClick={() => setRemoving(row)} data-testid={`installed-remove-${row.key}`}>
                      {t('in.remove')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <AlertDialog open={removing !== null} onOpenChange={(open) => (open ? undefined : setRemoving(null))}>
        <AlertDialogContent data-testid="installed-remove-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('in.remove.title', { key: removing?.key })}</AlertDialogTitle>
            <AlertDialogDescription>{t('in.remove.body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              {t('qi.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={uninstall.isPending}
              data-testid="installed-remove-ok"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (!target) return;
                setError(null);
                uninstall.mutate(target.key, { onSuccess: (key) => setNote(t('in.removed', { key })), onError: (e) => setError(messageOf(e)) });
              }}
            >
              {t('in.remove.ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {update ? (
        <UpdateDialog
          update={update}
          onClose={() => setUpdate(null)}
          onDone={(message) => {
            setNote(message);
            setUpdate(null);
          }}
        />
      ) : null}
    </div>
  );
}

const DIFF_CLASS = { add: 'block bg-emerald-500/20', del: 'block bg-red-500/20', hunk: 'block text-muted-foreground', ctx: 'block' } as const;

function UpdateDialog({ update, onClose, onDone }: { update: UpdateView; onClose: () => void; onDone: (message: string) => void }) {
  const t = useInstallText();
  const apply = useApplyUpdateMutation();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="update-dialog">
        <DialogHeader>
          <DialogTitle>{t('in.upd.title', { key: update.key })}</DialogTitle>
          <DialogDescription>{t('in.upd.sub', { from: update.from, to: update.to })}</DialogDescription>
        </DialogHeader>
        {update.modified ? (
          <p className="bg-warning/10 flex items-start gap-2 rounded p-2 text-xs" role="alert">
            <Icon n="alert" className="text-warning mt-0.5" />
            {t('in.upd.modified')}
          </p>
        ) : null}
        {update.files.length === 0 ? <p className="text-xs text-muted-foreground">{t('in.upd.nochange')}</p> : null}
        <div className="space-y-3" data-testid="update-diff">
          {update.files.map((file) => (
            <div key={file.path}>
              <p className="text-xs">
                <span className="text-muted-foreground">{t(`in.upd.change.${file.change}` as const)}</span> <span className="mono">{file.path}</span>
              </p>
              <pre className="mono mt-1 max-h-60 overflow-auto rounded bg-muted p-2 text-xs leading-snug">
                {file.diff.split('\n').map((line, index) => (
                  <span key={index} className={DIFF_CLASS[diffLineKind(line)]}>
                    {line || ' '}
                  </span>
                ))}
              </pre>
              {file.truncated ? <p className="text-xs text-muted-foreground">{t('in.upd.cut')}</p> : null}
            </div>
          ))}
        </div>
        {apply.isError ? (
          <p role="alert" className="text-xs text-error">
            {messageOf(apply.error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={apply.isPending}>
            {t('qi.cancel')}
          </Button>
          <Button
            type="button"
            disabled={apply.isPending}
            onClick={() => apply.mutate(update.token, { onSuccess: (key) => onDone(t('in.upd.done', { key })) })}
            data-testid="update-apply"
          >
            {apply.isPending ? <Icon n="loader" className="animate-spin" /> : null}
            {t('in.upd.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
