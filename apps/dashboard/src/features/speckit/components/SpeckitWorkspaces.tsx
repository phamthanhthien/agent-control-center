import { useMemo } from 'react';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { SpeckitConstitution, SpeckitData, SpeckitWorkspace } from '@/services/api/integrations-types';

const muted = 'text-xs text-muted-foreground';

/** Per workspace: whether Spec Kit is installed, with which integrations and preset; and the constitution beside it. */
export function SpeckitWorkspaces({ data, index = 0 }: { data: SpeckitData; index?: number }) {
  const { t } = useI18n();

  // A workspace without Spec Kit shows a dash, "not installed" and, when its folder is gone, the missing-path badge.
  const workspaceColumns = useMemo<DataTableColumnDef<SpeckitWorkspace>[]>(
    () => [
      {
        id: 'workspace',
        accessorFn: (ws) => ws.id,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
        cell: ({ row }) => <R>{row.original.id}</R>,
        meta: { label: t('d.sk.workspace'), cellClassName: 'mono' },
      },
      {
        id: 'integrations',
        enableSorting: false,
        header: t('d.sk.integrations'),
        cell: ({ row: { original: ws } }) =>
          ws.installed ? (
            <span className="flex gap-1">
              {ws.integrations.length === 0 ? <span className={muted}>{DASH}</span> : null}
              {ws.integrations.map((key) => (
                <Tag key={key} className="mono">
                  {key}
                </Tag>
              ))}
            </span>
          ) : (
            <span className={muted}>{DASH}</span>
          ),
        meta: { label: t('d.sk.integrations') },
      },
      {
        id: 'preset',
        enableSorting: false,
        header: t('d.sk.preset'),
        cell: ({ row: { original: ws } }) =>
          ws.installed ? <span className="mono text-xs">{ws.preset ?? DASH}</span> : <span className={muted}>{t('d.sk.not_installed_short')}</span>,
        meta: { label: t('d.sk.preset') },
      },
      {
        id: 'files',
        enableSorting: false,
        header: t('d.ws.files'),
        cell: ({ row: { original: ws } }) =>
          ws.installed ? (
            <StatusBadge kind="disabled" title={t('d.sk.owns_tip')}>
              <Icon n="minus" />
              {t('d.sk.owns')}
            </StatusBadge>
          ) : ws.pathMissing ? (
            <StatusBadge kind="error">
              <Icon n="x" />
              {t('d.sk.path_missing')}
            </StatusBadge>
          ) : (
            <span className={muted}>{DASH}</span>
          ),
        meta: { label: t('d.ws.files') },
      },
    ],
    [t]
  );

  const constitutionColumns = useMemo<DataTableColumnDef<SpeckitConstitution>[]>(
    () => [
      {
        id: 'workspace',
        accessorFn: (c) => c.id,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
        cell: ({ row }) => <R>{row.original.id}</R>,
        meta: { label: t('d.sk.workspace'), cellClassName: 'mono' },
      },
      {
        id: 'version',
        enableSorting: false,
        header: t('d.sk.version'),
        cell: ({ row: { original: c } }) => <span className={c.version ? 'mono' : 'mono text-muted-foreground'}>{c.version ?? DASH}</span>,
        meta: { label: t('d.sk.version') },
      },
      {
        id: 'amended',
        accessorFn: (c) => c.amended ?? '',
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.amended')}</DataTableColumnHeader>,
        cell: ({ row }) => row.original.amended ?? DASH,
        meta: { label: t('d.sk.amended'), cellClassName: 'text-muted-foreground' },
      },
      {
        id: 'status',
        enableSorting: false,
        header: t('m.ws.c.status'),
        cell: ({ row: { original: c } }) =>
          c.status === 'present' ? (
            <StatusBadge kind="synced">
              <Icon n="check" />
              {t('d.sk.present')}
            </StatusBadge>
          ) : c.status === 'behind' ? (
            <StatusBadge kind="drift">
              <Icon n="alert" />
              {t('d.sk.behind', { v: c.latest ?? DASH })}
            </StatusBadge>
          ) : (
            <StatusBadge kind="disabled">
              <Icon n="minus" />
              {t('d.sk.none')}
            </StatusBadge>
          ),
        meta: { label: t('m.ws.c.status') },
      },
    ],
    [t]
  );

  const empty = t('d.sk.no_repos');
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <SectionMotion index={index}>
        <Card size="flat" render={<section aria-labelledby="h-int" />} className="h-full overflow-hidden">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-int" className="text-[15px] font-semibold">
              {t('d.sk.int_title')}
            </h2>
            <span className="text-xs text-muted-foreground">{t('d.sk.int_key')}</span>
          </div>
          <DataTable
            columns={workspaceColumns}
            data={data.workspaces}
            getRowId={(ws) => ws.id}
            empty={empty}
            layout="auto"
            density="compact"
            rowClassName={(ws) => `${ws.pathMissing ? 'opacity-80' : ''} hover:bg-accent/50`}
          />
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.sk.foreign')}</p>
        </Card>
      </SectionMotion>

      <SectionMotion index={index + 1}>
        <Card size="flat" render={<section aria-labelledby="h-con" />} className="h-full overflow-hidden">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-con" className="text-[15px] font-semibold">
              {t('d.sk.constitution')}
            </h2>
            <span className="mono text-xs text-muted-foreground">.specify/memory/constitution.md</span>
          </div>
          <DataTable
            columns={constitutionColumns}
            data={data.constitutions}
            getRowId={(c) => c.id}
            // The constitution list follows the workspaces: it is empty exactly when no workspace is registered.
            empty={data.workspaces.length === 0 ? empty : undefined}
            layout="auto"
            density="compact"
            rowClassName="hover:bg-accent/50"
          />
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{t('d.sk.constitution_hint')}</p>
        </Card>
      </SectionMotion>
    </div>
  );
}
