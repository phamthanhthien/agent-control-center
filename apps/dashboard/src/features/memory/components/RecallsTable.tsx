import type { MemoryListResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { R } from '@/components/common/Redact';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { MemoryTypeChip } from './MemoryChips';

type RecallRow = MemoryListResponse['recalls'][number];

/** Which memory went into which session, by which path, and when (the recall log). */
export function RecallsTable({ rows, nowMs, showRepo = true }: { rows: RecallRow[]; nowMs: number; showRepo?: boolean }) {
  const { t } = useI18n();
  if (rows.length === 0) return <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">{t('d.mem.recalls.none')}</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('d.mem.c.text')}</TableHead>
          <TableHead>{t('d.mem.c.type')}</TableHead>
          {showRepo ? <TableHead>{t('d.mem.c.repo')}</TableHead> : null}
          <TableHead>{t('d.mem.recalls.path')}</TableHead>
          <TableHead>{t('d.mem.recalls.session')}</TableHead>
          <TableHead className="text-right">{t('d.mem.recalls.score')}</TableHead>
          <TableHead>{t('d.mem.c.updated')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id}>
            <TableCell className="max-w-[48ch] whitespace-normal">
              <Link className="hover:underline" to="/memory/$id" params={{ id: row.memoryId }}>
                {row.text}
              </Link>
            </TableCell>
            <TableCell>
              <MemoryTypeChip type={row.type} />
            </TableCell>
            {showRepo ? (
              <TableCell className="mono text-xs whitespace-nowrap">{row.workspace ? <R kind="repo">{row.workspace}</R> : t('d.mem.scope.global')}</TableCell>
            ) : null}
            <TableCell>
              <Badge variant="tag">{row.path}</Badge>
            </TableCell>
            <TableCell className="mono text-xs">
              {row.sessionId ? (
                <Link className="hover:underline" to="/memory/sessions/$id" params={{ id: row.sessionId }}>
                  {row.sessionId.slice(0, 8)}
                </Link>
              ) : (
                '—'
              )}
            </TableCell>
            <TableCell className="mono text-right text-xs">{row.score === null ? '—' : row.score.toFixed(2)}</TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              <Ago iso={row.createdAt} nowMs={nowMs} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
