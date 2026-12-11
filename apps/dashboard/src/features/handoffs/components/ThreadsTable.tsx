import { Fragment, useState } from 'react';
import type { ThreadRow } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import { useSessionHandoffQuery } from '@/services/queries/handoffs/useSessionHandoffQuery';
import { toolName } from '../lib/handoff';
import { HandoffCardView } from './HandoffCardView';
import { HandoffChip } from './HandoffChip';
import { Hidden } from './Hidden';
import { ResumeButton } from './ResumeButton';

/** The handoff of the thread a session belongs to, read when the row is opened. */
function ThreadDetail({ row }: { row: ThreadRow }) {
  const query = useSessionHandoffQuery(row.workspace, row.lastSessionId ?? '', row.lastSessionId !== null);
  if (query.isPending) return <PageSkeleton cards={0} rows={2} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <HandoffCardView card={query.data} showThreads={false} />;
}

/** Threads, one row per repo and branch. A row with a session opens its full handoff card below it. */
export function ThreadsTable({ rows, nowMs }: { rows: ThreadRow[]; nowMs: number }) {
  const { t } = useI18n();
  const [openKey, setOpenKey] = useState<string | null>(null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('d.th.repo')}</TableHead>
          <TableHead>{t('d.th.branch')}</TableHead>
          <TableHead>{t('d.th.status')}</TableHead>
          <TableHead>{t('d.th.goal')}</TableHead>
          <TableHead>{t('d.th.next')}</TableHead>
          <TableHead>{t('d.th.updated')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('m.ws.c.action')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const key = `${row.workspace}/${row.branch}/${row.spec}`;
          const expanded = openKey === key && row.lastSessionId !== null;
          return (
            <Fragment key={key}>
              <TableRow>
                <TableCell className="mono text-xs">
                  <Link className="hover:underline" to="/workspaces/$id" params={{ id: row.workspace }}>
                    <R kind="repo">{row.workspace}</R>
                  </Link>
                </TableCell>
                <TableCell className="mono text-xs">
                  {row.branch}
                  {row.spec ? (
                    <span className="text-muted-foreground">
                      {' '}
                      {DOT} {row.spec}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <HandoffChip status={row.status} />
                </TableCell>
                <TableCell className="max-w-[22rem] truncate text-[13px]">
                  {row.goal ? <Hidden>{row.goal}</Hidden> : <span className="text-muted-foreground">{DASH}</span>}
                </TableCell>
                <TableCell className="max-w-[22rem] truncate text-[13px]">
                  {row.next ? <Hidden>{row.next}</Hidden> : <span className="text-muted-foreground">{DASH}</span>}
                </TableCell>
                <TableCell className="text-[13px] whitespace-nowrap text-muted-foreground">
                  <Ago iso={row.updatedAt} nowMs={nowMs} /> {DOT} {toolName(row.tool, row.surface)}
                </TableCell>
                <TableCell>
                  <span className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                    {row.lastSessionId ? (
                      <Button
                        variant="ghost"
                        size="compact"
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`thread-${key}`}
                        onClick={() => setOpenKey(expanded ? null : key)}
                      >
                        <Icon n={expanded ? 'chevd' : 'chev'} />
                        {t('d.th.details')}
                      </Button>
                    ) : null}
                    <ResumeButton prompt={row.resumePrompt} variant="secondary" size="compact" className="whitespace-nowrap" />
                  </span>
                </TableCell>
              </TableRow>
              {expanded ? (
                <TableRow>
                  <TableCell colSpan={7} className="bg-muted/20 p-4 whitespace-normal" id={`thread-${key}`}>
                    <ThreadDetail row={row} />
                  </TableCell>
                </TableRow>
              ) : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
