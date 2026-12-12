import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import { R } from '@/components/common/Redact';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { Progress } from '@/components/ui/progress';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { SpeckitSpecRow } from '@/services/api/integrations-types';
import { currentStage, taskPercent } from '../lib/speckit';
import { PhaseDots } from './PhaseDots';

/** Specs found in `specs/*` of the workspaces: phases, tasks done, the agent, and a link to the sessions of the feature. */
export function SpecsTable({ specs, showWorkspace = true }: { specs: SpeckitSpecRow[]; showWorkspace?: boolean }) {
  const { t } = useI18n();
  const columns = useMemo<DataTableColumnDef<SpeckitSpecRow>[]>(
    () => [
      ...(showWorkspace
        ? [
            {
              id: 'workspace',
              accessorFn: (spec) => spec.workspace,
              header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
              cell: ({ row }) => (
                <Link to="/workspaces/$id" params={{ id: row.original.workspace }} className="hover:underline">
                  <R>{row.original.workspace}</R>
                </Link>
              ),
              meta: { label: t('d.sk.workspace'), cellClassName: 'mono' },
            } satisfies DataTableColumnDef<SpeckitSpecRow>,
          ]
        : []),
      {
        id: 'spec',
        accessorFn: (spec) => spec.name,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.spec')}</DataTableColumnHeader>,
        cell: ({ row: { original: spec } }) => (
          <>
            <Link
              to="/sessions"
              search={{ repo: spec.workspace, feature: spec.name }}
              className="mono text-xs text-primary hover:underline"
              title={t('v.ws_speckit_open')}
            >
              specs/{spec.name}
            </Link>
            <p className="text-xs text-muted-foreground">{t(`d.sk.stage.${currentStage(spec.phases)}`)}</p>
          </>
        ),
        meta: { label: t('d.sk.spec') },
      },
      {
        id: 'phases',
        enableSorting: false,
        header: t('d.sk.phases'),
        cell: ({ row: { original: spec } }) => (
          <span className="flex items-center gap-1.5">
            <PhaseDots phases={spec.phases} />
            {spec.skipClarify ? <Tag title={t('d.sk.skip_tip')}>{t('d.sk.skip')}</Tag> : null}
          </span>
        ),
        meta: { label: t('d.sk.phases') },
      },
      {
        id: 'tasks',
        accessorFn: (spec) => taskPercent(spec.done, spec.total),
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.tasks')}</DataTableColumnHeader>,
        cell: ({ row: { original: spec } }) => (
          <div className="flex items-center gap-2">
            <Progress value={taskPercent(spec.done, spec.total)} className="w-32 gap-0" />
            <span className="mono text-xs tabular-nums">
              {spec.done} / {spec.total || DASH}
            </span>
          </div>
        ),
        meta: { label: t('d.sk.tasks'), headClassName: 'w-56' },
      },
      {
        id: 'agent',
        enableSorting: false,
        header: t('d.sk.agent'),
        cell: ({ row: { original: spec } }) =>
          spec.agent ? <Tag title={spec.agent.source === 'assigned' ? t('d.sk.agent_assigned') : t('d.sk.agent_session')}>{spec.agent.id}</Tag> : DASH,
        meta: { label: t('d.sk.agent'), cellClassName: 'text-xs text-muted-foreground' },
      },
      {
        id: 'updated',
        accessorFn: (spec) => spec.updated,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.updated')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.updated,
        meta: { label: t('d.sk.updated'), cellClassName: 'text-muted-foreground' },
      },
    ],
    [t, showWorkspace]
  );
  return (
    <DataTable
      columns={columns}
      data={specs}
      getRowId={(spec) => `${spec.workspace}/${spec.name}`}
      layout="auto"
      density="compact"
      rowClassName="hover:bg-accent/50"
    />
  );
}
