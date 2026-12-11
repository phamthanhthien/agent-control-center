import { Link } from '@tanstack/react-router';
import { R } from '@/components/common/Redact';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { SpeckitSpecRow } from '@/services/api/integrations-types';
import { currentStage, taskPercent } from '../lib/speckit';
import { PhaseDots } from './PhaseDots';

/** Specs found in `specs/*` of the workspaces: phases, tasks done, the agent, and a link to the sessions of the feature. */
export function SpecsTable({ specs, showWorkspace = true }: { specs: SpeckitSpecRow[]; showWorkspace?: boolean }) {
  const { t } = useI18n();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {showWorkspace ? <TableHead>{t('d.sk.workspace')}</TableHead> : null}
          <TableHead>{t('d.sk.spec')}</TableHead>
          <TableHead>{t('d.sk.phases')}</TableHead>
          <TableHead className="w-56">{t('d.sk.tasks')}</TableHead>
          <TableHead>{t('d.sk.agent')}</TableHead>
          <TableHead>{t('d.sk.updated')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {specs.map((spec) => (
          <TableRow key={`${spec.workspace}/${spec.name}`} className="hover:bg-accent/50">
            {showWorkspace ? (
              <TableCell className="mono">
                <Link to="/workspaces/$id" params={{ id: spec.workspace }} className="hover:underline">
                  <R>{spec.workspace}</R>
                </Link>
              </TableCell>
            ) : null}
            <TableCell>
              <Link
                to="/sessions"
                search={{ repo: spec.workspace, feature: spec.name }}
                className="mono text-xs text-primary hover:underline"
                title={t('v.ws_speckit_open')}
              >
                specs/{spec.name}
              </Link>
              <p className="text-xs text-muted-foreground">{t(`d.sk.stage.${currentStage(spec.phases)}`)}</p>
            </TableCell>
            <TableCell>
              <span className="flex items-center gap-1.5">
                <PhaseDots phases={spec.phases} />
                {spec.skipClarify ? <Tag title={t('d.sk.skip_tip')}>{t('d.sk.skip')}</Tag> : null}
              </span>
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Progress value={taskPercent(spec.done, spec.total)} className="w-32 gap-0" />
                <span className="mono text-xs tabular-nums">
                  {spec.done} / {spec.total || DASH}
                </span>
              </div>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {spec.agent ? <Tag title={spec.agent.source === 'assigned' ? t('d.sk.agent_assigned') : t('d.sk.agent_session')}>{spec.agent.id}</Tag> : DASH}
            </TableCell>
            <TableCell className="text-muted-foreground">{spec.updated}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
