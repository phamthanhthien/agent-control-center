import type { ConfigBackupRow, ConfigFileRow, ConfigWriteRow } from '@acc/server-client/browser';
import { useState } from 'react';
import { CodeCopy } from '@/components/common/CodeCopy';
import { Confirm } from '@/components/common/Confirm';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { postConfigRestore } from '@/services/api/settings';
import type { ActionResult } from '@/services/api/types';
import { useConfigDiffQuery, useConfigFilesQuery, useConfigHistoryQuery } from '@/services/queries/settings/useConfigFilesQuery';
import { SettingsHeader } from '../components/SettingsHeader';
import { diffLines, formatBytes, restoreCommand, writeStatusKind, type DiffLineKind } from '../lib/config-files';

const LIST_COMMAND = 'acc config backups';
const LINE_CLASS: Record<DiffLineKind, string> = {
  add: 'bg-synced/10 text-synced',
  del: 'bg-error/10 text-error',
  hunk: 'text-primary',
  meta: 'text-muted-foreground',
  context: '',
};

type Translate = ReturnType<typeof useI18n>['t'];

const WRITE_STATUS = { written: 'd.cf.st_written', unchanged: 'd.cf.st_unchanged', refused: 'd.cf.st_refused' } as const;

function when(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale);
}

function WriteStatus({ write, t }: { write: ConfigWriteRow; t: Translate }) {
  return <StatusBadge kind={writeStatusKind(write.status)}>{t(WRITE_STATUS[write.status])}</StatusBadge>;
}

/** One copy against the file now: unified diff, secret values masked by the server. */
function ConfigDiff({ file, id }: { file: string; id: string }) {
  const { t } = useI18n();
  const query = useConfigDiffQuery(file, id, true);
  if (query.isPending) return <p className="px-4 py-2 text-xs text-muted-foreground">{t('d.cf.loading')}</p>;
  if (query.isError) return <p className="px-4 py-2 text-xs text-error">{t('d.cf.diff_failed')}</p>;
  if (query.data.same) return <p className="px-4 py-2 text-xs text-muted-foreground">{t('d.cf.diff_same')}</p>;
  return (
    <div className="border-t bg-muted/30 px-4 py-2">
      <p className="mb-1 text-xs text-muted-foreground">{t('d.cf.diff_note')}</p>
      <pre className="mono max-h-80 overflow-auto rounded-md border bg-background py-1 text-xs" data-config-diff={id}>
        {diffLines(query.data.diff).map((line, index) => (
          <div key={index} className={cn('px-2 whitespace-pre', LINE_CLASS[line.kind])}>
            {line.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  );
}

function ConfigBackupItem({ file, backup }: { file: ConfigFileRow; backup: ConfigBackupRow }) {
  const { t, locale } = useI18n();
  const [showDiff, setShowDiff] = useState(false);
  const restore = async (): Promise<ActionResult> => {
    try {
      return { ok: true, message: (await postConfigRestore(file.path, backup.id)).message };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  };
  return (
    <li data-backup={backup.id}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
        <div className="min-w-0 text-[13px]">
          <span>{when(backup.at, locale)}</span>
          <span className="ml-2 text-xs text-muted-foreground">
            {backup.legacy ? t('d.cf.first_copy') : backup.by} · {formatBytes(backup.bytes)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" aria-expanded={showDiff} onClick={() => setShowDiff((open) => !open)}>
            {showDiff ? t('d.cf.diff_hide') : t('d.cf.diff')}
          </Button>
          <Confirm
            k="restoreConfig"
            cli={restoreCommand(file.path, backup.id)}
            action={restore}
            trigger={
              <Button type="button" variant="secondary">
                {t('d.cf.restore')}
              </Button>
            }
          />
        </div>
      </div>
      {showDiff ? <ConfigDiff file={file.path} id={backup.id} /> : null}
    </li>
  );
}

function ConfigHistory({ file }: { file: ConfigFileRow }) {
  const { t, locale } = useI18n();
  const query = useConfigHistoryQuery(file.path, true);
  if (query.isPending) return <p className="border-t px-4 py-3 text-xs text-muted-foreground">{t('d.cf.loading')}</p>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { backups, writes } = query.data;
  return (
    <div className="border-t">
      <h3 className="lbl px-4 pt-3">{t('d.cf.copies')}</h3>
      <ul className="divide-y">
        {backups.map((backup) => (
          <ConfigBackupItem key={backup.id} file={file} backup={backup} />
        ))}
      </ul>
      <h3 className="lbl px-4 pt-3">{t('d.cf.writes')}</h3>
      {writes.length === 0 ? (
        <p className="px-4 py-2 pb-3 text-xs text-muted-foreground">{t('d.cf.no_writes')}</p>
      ) : (
        <ul className="divide-y pb-2">
          {writes.map((write) => (
            <li key={`${write.at}-${write.by}-${write.backupId ?? ''}`} className="flex flex-wrap items-center gap-2 px-4 py-1.5 text-xs">
              <WriteStatus write={write} t={t} />
              <span>{write.by}</span>
              <span className="text-muted-foreground">{when(write.at, locale)}</span>
              {write.reason ? <span className="text-muted-foreground">({write.reason})</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConfigFileItem({ file }: { file: ConfigFileRow }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const last = file.lastWrite;
  return (
    <li data-config-file={file.path}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="mono truncate text-[13px] font-medium" title={file.path}>
            {file.display}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>{file.backups === 1 ? t('d.cf.copies_one') : t('d.cf.copies_n', { n: file.backups })}</span>
            <span>{t('d.cf.latest', { time: when(file.latestAt, locale) })}</span>
            {last ? <span>{t('d.cf.last_write', { status: t(WRITE_STATUS[last.status]), by: last.by })}</span> : null}
            {file.exists ? null : <Tag>{t('d.cf.missing')}</Tag>}
          </p>
        </div>
        <Button type="button" variant="secondary" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          <Icon n="history" />
          {open ? t('d.cf.hide') : t('d.cf.history')}
        </Button>
      </div>
      {open ? <ConfigHistory file={file} /> : null}
    </li>
  );
}

/** Settings > Config files: the copies ACC keeps before it changes a config file, their diff and restore (`acc config backups|diff|restore`). */
export function ConfigFilesPage() {
  const { t } = useI18n();
  const query = useConfigFilesQuery();
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { files, backupsDir } = query.data;
  return (
    <div data-page="settings-config-files" className="max-w-4xl space-y-4">
      <SettingsHeader title={t('d.cf.title')} sub={t('d.cf.sub')} />
      <SectionMotion index={1}>
        {files.length === 0 ? (
          <EmptyPanel icon="history" title={t('d.cf.none_title')} text={t('d.cf.none_text')} cli={LIST_COMMAND} />
        ) : (
          <Card size="flat" render={<section aria-label={t('d.cf.title')} />}>
            <ul className="divide-y">
              {files.map((file) => (
                <ConfigFileItem key={file.path} file={file} />
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
              <span>
                {t('d.cf.folder')} <span className="mono">{backupsDir}</span>, {t('d.cf.folder_h')}
              </span>
              <CodeCopy cmd={LIST_COMMAND} />
            </div>
          </Card>
        )}
      </SectionMotion>
    </div>
  );
}
