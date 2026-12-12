import { Ago } from '@/components/common/Ago';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import { runDuration, runKind, type Run } from '../lib/runs';
import { modeLabel } from '../lib/workspaces-state';

/** Sync history of one workspace: one row per `acc sync` run, newest first. */
export function RunsTab({ runs, nowMs }: { runs: Run[]; nowMs: number }) {
  const { t } = useI18n();
  if (runs.length === 0)
    return (
      <Card size="flat" className="px-4 py-10 text-center text-[13px] text-muted-foreground">
        {t('d.ws.runs_none')}
      </Card>
    );
  return (
    <Card size="flat" className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('m.ws.c.status')}</TableHead>
            <TableHead>{t('m.ws.c.last')}</TableHead>
            <TableHead>{t('m.ws.c.rules')}</TableHead>
            <TableHead>{t('m.ws.c.content')}</TableHead>
            <TableHead>{t('m.ws.c.machine')}</TableHead>
            <TableHead className="text-right">{t('d.ws.files')}</TableHead>
            <TableHead className="text-right">{t('d.ws.duration')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {runs.slice(0, 50).map((run) => (
            <TableRow key={run.id}>
              <TableCell>
                <StatusBadge kind={runKind(run.result)}>{run.result}</StatusBadge>
              </TableCell>
              <TableCell>
                <Ago iso={run.startedAt} nowMs={nowMs} />
              </TableCell>
              <TableCell className="mono">{run.rulesVersion}</TableCell>
              <TableCell className="mono">{modeLabel(run.contentMode)}</TableCell>
              <TableCell className="mono text-xs">
                <R kind="machine">{run.machineId}</R>
              </TableCell>
              <TableCell className="mono text-right">{run.files}</TableCell>
              <TableCell className="mono text-right">{runDuration(run) ?? DASH}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {runs.length > 50 ? <p className="border-t px-4 py-2 text-xs text-muted-foreground">{t('d.ws.runs_more', { n: runs.length - 50 })}</p> : null}
    </Card>
  );
}
