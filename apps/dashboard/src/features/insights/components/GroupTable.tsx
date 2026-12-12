import type { InsightsResponse } from '@acc/server-client/browser';
import type { ReactNode } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import { formatCost, formatTokens } from '@/lib/usage-range';
import { percent } from '../lib/insights-format';
import { SectionEmpty } from './InsightsSection';

type Group = InsightsResponse['byDay'][number];

/** A token total, or "not reported" when the tool sent none. Never a zero in its place. */
export function Tokens({ value }: { value: number | null }) {
  const { t } = useI18n();
  const text = formatTokens(value);
  return text === null ? (
    <span className="text-muted-foreground italic" title={t('i.nr.tip')}>
      {t('i.nr')}
    </span>
  ) : (
    <span className="mono">{text}</span>
  );
}

/** Sessions, turns, calls, failures, edits, tokens, cost and peak context of each group (day, agent or repo). */
export function GroupTable({ rows, label, cell }: { rows: Group[]; label: string; cell: (row: Group) => ReactNode }) {
  const { t } = useI18n();
  if (rows.length === 0) return <SectionEmpty />;
  const showCost = rows.some((row) => row.cost !== null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{label}</TableHead>
          <TableHead className="text-right">{t('i.c.sessions')}</TableHead>
          <TableHead className="text-right">{t('i.c.turns')}</TableHead>
          <TableHead className="text-right">{t('i.c.calls')}</TableHead>
          <TableHead className="text-right">{t('i.c.fail')}</TableHead>
          <TableHead className="text-right">{t('i.c.edits')}</TableHead>
          <TableHead className="text-right">{t('i.c.tokens')}</TableHead>
          {showCost ? <TableHead className="text-right">{t('i.c.cost')}</TableHead> : null}
          <TableHead className="text-right">{t('i.c.peak')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableCell>{cell(row)}</TableCell>
            <TableCell className="mono text-right">{row.sessions}</TableCell>
            <TableCell className="mono text-right">{row.turns}</TableCell>
            <TableCell className="mono text-right">{row.toolCalls}</TableCell>
            <TableCell className="mono text-right">{percent(row.failureRate)}</TableCell>
            <TableCell className="mono text-right">{row.edits}</TableCell>
            <TableCell className="text-right">
              <Tokens value={row.tokens} />
            </TableCell>
            {showCost ? <TableCell className="mono text-right">{row.cost ? formatCost(row.cost) : DASH}</TableCell> : null}
            <TableCell className="mono text-right">{row.peakContextPct === null ? DASH : `${row.peakContextPct}%`}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
