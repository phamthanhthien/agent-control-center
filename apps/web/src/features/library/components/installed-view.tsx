'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { InstalledRow2 } from '@acc/cli';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { Button } from '@acc/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { Tag } from '@acc/ui/components/tag';
import { EmptyState } from '@/components/common/empty-state';
import { Icon } from '@/components/common/icon';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/data-table';
import { applyUpdateAction, checkUpdatesAction, planUpdateAction, uninstallAction, type UpdateView } from '@/features/library/server/install-actions';
import { useQi } from './use-qi';

const when = (iso: string): string => iso.slice(0, 16).replace('T', ' ');

/** What quick install put in the library, where it came from, and whether the source has a newer version. */
export function InstalledView({ rows }: { rows: InstalledRow2[] }) {
  const t = useQi();
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [removing, setRemoving] = useState<InstalledRow2 | null>(null);
  const [update, setUpdate] = useState<UpdateView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const auto = useRef(false);

  const check = async (force: boolean) => {
    setChecking(true);
    setError(null);
    const res = await checkUpdatesAction(force);
    setChecking(false);
    if (res.ok) {
      if (force) setNote(res.updates > 0 ? t('in.check.some', { n: res.updates }) : t('in.check.none'));
      router.refresh();
    } else setError(res.message);
  };

  // Once per visit, ask for what is due (an item is asked at most once a day).
  useEffect(() => {
    if (auto.current || rows.length === 0) return;
    auto.current = true;
    void checkUpdatesAction(false).then((res) => {
      if (res.ok) router.refresh();
    });
  }, [rows.length, router]);

  const openUpdate = (row: InstalledRow2) =>
    start(async () => {
      setError(null);
      const res = await planUpdateAction(row.key);
      if (res.ok) setUpdate(res.update);
      else setError(res.message);
    });

  if (rows.length === 0) {
    return <EmptyState icon="download" tone="bg-primary/10 text-primary" title={t('in.title')} text={t('in.empty')} />;
  }

  return (
    <div className="space-y-3" data-testid="installed-view">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{t('in.sub')}</p>
        <Button type="button" variant="secondary" size="sm" disabled={checking} onClick={() => void check(true)} data-testid="installed-check">
          <Icon n={checking ? 'loader' : 'refresh'} className={checking ? 'animate-spin' : undefined} />
          {checking ? t('in.checking') : t('in.check')}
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
          {rows.map((row) => (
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
                    {row.check.error ? t('in.check.error', { message: row.check.error }) : t('in.checked', { when: when(row.check.at) })}
                  </p>
                ) : null}
              </TableCell>
              <TableCell className="text-xs">
                {row.scope.type === 'global' ? t('in.scope.global') : row.scope.ids.join(', ')}
                {row.loadMode === 'on-demand' ? <span className="text-muted-foreground"> · {t('in.load.demand')}</span> : null}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-1.5">
                  {row.check?.updateAvailable ? (
                    <Button type="button" size="sm" disabled={pending} onClick={() => openUpdate(row)} data-testid={`installed-update-btn-${row.key}`}>
                      {t('in.updatebtn')}
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="secondary" onClick={() => setRemoving(row)} data-testid={`installed-remove-${row.key}`}>
                    {t('in.remove')}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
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
              disabled={pending}
              data-testid="installed-remove-ok"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (!target) return;
                start(async () => {
                  const res = await uninstallAction(target.key);
                  if (res.ok) {
                    setNote(t('in.removed', { key: res.key }));
                    router.refresh();
                  } else setError(res.message);
                });
              }}
            >
              {t('in.remove.ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {update ? (
        <UpdateDialog update={update} onClose={() => setUpdate(null)} onDone={(message) => (setNote(message), setUpdate(null), router.refresh())} />
      ) : null}
    </div>
  );
}

function UpdateDialog({ update, onClose, onDone }: { update: UpdateView; onClose: () => void; onDone: (message: string) => void }) {
  const t = useQi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const apply = async () => {
    setBusy(true);
    const res = await applyUpdateAction(update.token);
    setBusy(false);
    if (res.ok) onDone(t('in.upd.done', { key: res.key }));
    else setError(res.message);
  };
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
                  <span
                    key={index}
                    className={
                      line.startsWith('+')
                        ? 'block bg-emerald-500/20'
                        : line.startsWith('-')
                          ? 'block bg-red-500/20'
                          : line.startsWith('@@')
                            ? 'block text-muted-foreground'
                            : 'block'
                    }
                  >
                    {line || ' '}
                  </span>
                ))}
              </pre>
              {file.truncated ? <p className="text-xs text-muted-foreground">{t('in.upd.cut')}</p> : null}
            </div>
          ))}
        </div>
        {error ? (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            {t('qi.cancel')}
          </Button>
          <Button type="button" disabled={busy} onClick={() => void apply()} data-testid="update-apply">
            {busy ? <Icon n="loader" className="animate-spin" /> : null}
            {t('in.upd.apply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
