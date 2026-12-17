import { useMemo } from 'react';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { Tag } from '@/components/ui/tag';
import { ADAPTER_BADGE } from '@/features/workspaces/lib/adapters';
import { useI18n } from '@/hooks/useI18n';
import type { MatrixCell, TargetCard, TargetsData } from '@/services/api/integrations-types';
import { useTargetsQuery } from '@/services/queries/integrations/useTargetsQuery';
import { SettingsHeader } from '../components/SettingsHeader';

function TargetStatus({ card }: { card: TargetCard }) {
  const { t } = useI18n();
  if (!card.enabled)
    return (
      <StatusBadge kind="disabled" tip="st_disabled">
        <Icon n="minus" />
        {t('m.st.disabled')}
      </StatusBadge>
    );
  if (card.drift > 0)
    return (
      <StatusBadge kind="drift">
        <Icon n="alert" />
        {t('m.st.drift')} {card.drift}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="synced" tip="st_synced">
      <Icon n="check" />
      {t('m.st.synced')}
    </StatusBadge>
  );
}

function TargetCardView({ card }: { card: TargetCard }) {
  const { t } = useI18n();
  const off = !card.enabled;
  return (
    <Card size="flat" render={<article aria-label={card.name} />} className={off ? 'border-dashed p-4' : 'p-4'}>
      <div className="flex items-start gap-3">
        <span
          className={`grid size-9 place-items-center rounded-md font-semibold ${card.chart ? ADAPTER_BADGE[`chart-${card.chart}`] : 'border border-dashed text-muted-foreground'}`}
        >
          {card.letter}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">
            {card.name}
            {card.custom ? <Tag className="ml-1">{t('d.set.custom')}</Tag> : null}
          </h2>
          <p className="mono text-xs text-muted-foreground">{card.meta}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {card.tags.map((tag) => (
          <Tag key={tag.label} active={tag.on && !off}>
            {tag.label}
          </Tag>
        ))}
      </div>
      <dl className={`mt-3 grid grid-cols-2 gap-y-1 text-xs ${off ? 'text-muted-foreground' : ''}`.trim()}>
        {card.rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className={off ? undefined : 'text-muted-foreground'}>{row.label}</dt>
            <dd className={[row.mono ? 'mono' : '', row.truncate ? 'truncate' : ''].filter(Boolean).join(' ') || undefined}>{row.value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex items-center gap-2 border-t pt-3">
        <TargetStatus card={card} />
        <span className="ml-auto" />
        {off && card.offByDefault ? <span className="text-xs text-muted-foreground">{t('d.set.off_default')}</span> : null}
        <span className="mono text-xs text-muted-foreground">{off ? `acc target enable ${card.id}` : `acc target disable ${card.id}`}</span>
      </div>
    </Card>
  );
}

function MatrixBadge({ cell }: { cell: MatrixCell }) {
  const { t } = useI18n();
  if (cell.kind === 'ok')
    return (
      <StatusBadge kind="synced">
        <Icon n="check" />
        {t('d.set.cell_ok')}
      </StatusBadge>
    );
  if (cell.kind === 'drift')
    return (
      <StatusBadge kind="drift">
        <Icon n="alert" />
        {cell.n}
      </StatusBadge>
    );
  if (cell.kind === 'skipped')
    return (
      <StatusBadge kind="disabled" title={t('d.set.cell_skipped_tip', { n: cell.n })}>
        <Icon n="minus" />
        {t('d.set.cell_skipped', { n: cell.n })}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled">
      <Icon n="minus" />
      {t('d.set.cell_off')}
    </StatusBadge>
  );
}

type MatrixRow = TargetsData['matrix']['rows'][number];

const matrixRowId = (row: MatrixRow) => row.id;

/** Settings > AI tools: one card per adapter and the adapter by workspace matrix (apps/web `/settings/ai-tools`). */
export function TargetsPage() {
  const { t } = useI18n();
  const query = useTargetsQuery();
  const matrixColumns = query.data?.matrix.columns;
  // One column per adapter, built from the read; the workspace column sorts by name.
  const columns = useMemo<DataTableColumnDef<MatrixRow>[]>(
    () => [
      {
        id: 'workspace',
        accessorFn: (row) => row.id,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
        cell: ({ row }) => <R>{row.original.id}</R>,
        meta: { cellClassName: 'mono' },
      },
      ...(matrixColumns ?? []).map((adapter, index): DataTableColumnDef<MatrixRow> => ({
        id: adapter.id,
        enableSorting: false,
        header: () => adapter.name,
        cell: ({ row }) => {
          const cell = row.original.cells[index];
          return cell ? <MatrixBadge cell={cell} /> : null;
        },
        meta: { align: 'center' },
      })),
    ],
    [t, matrixColumns]
  );
  if (query.isPending) return <PageSkeleton cards={6} rows={3} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const { cards, matrix } = query.data;
  return (
    <div data-page="targets" className="mx-auto max-w-[1440px] space-y-4">
      <SettingsHeader
        title={
          <>
            {t('d.set.targets')}
            <Tip k="adapter" />
          </>
        }
        sub={
          <>
            {t('d.set.targets_sub')} <span className="mono">acc.config.yaml {'\u2192'} targets</span>
          </>
        }
        actions={<span className="mono hidden text-xs text-muted-foreground lg:inline">acc target add &lt;id&gt;</span>}
      />
      <SectionMotion index={1}>
        <p className="text-[13px] text-muted-foreground">{t('d.hint.tg.page')}</p>
      </SectionMotion>
      {cards.length === 0 ? (
        <SectionMotion index={2}>
          <EmptyPanel icon="plug" title={t('d.set.targets_none')} text={t('d.set.targets_none_text')} cli="acc target add <id>" />
        </SectionMotion>
      ) : (
        <Stagger className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <StaggerItem key={card.id}>
              <TargetCardView card={card} />
            </StaggerItem>
          ))}
        </Stagger>
      )}
      <SectionMotion index={3}>
        <Card size="flat" render={<section aria-labelledby="h-m" />} className="overflow-hidden">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-m" className="text-[15px] font-semibold">
              {t('d.set.matrix')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('d.set.matrix_sub')}</p>
          </div>
          <DataTable
            columns={columns}
            data={matrix.rows}
            getRowId={matrixRowId}
            layout="auto"
            density="compact"
            empty={<span className="block text-left">{t('d.sk.no_repos')}</span>}
          />
        </Card>
      </SectionMotion>
    </div>
  );
}
