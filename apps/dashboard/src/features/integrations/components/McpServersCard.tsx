import { useMemo } from 'react';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { McpData, McpServerRow } from '@/services/api/integrations-types';

const serverRowId = (server: McpServerRow) => server.id;

const serverRowClass = (server: McpServerRow) => `${server.enabled ? '' : 'text-muted-foreground'} hover:bg-accent/50`;

function ServerStatus({ server }: { server: McpServerRow }) {
  const { t } = useI18n();
  if (!server.enabled)
    return (
      <StatusBadge kind="disabled" tip="st_disabled">
        <Icon n="minus" />
        {t('m.st.disabled')}
      </StatusBadge>
    );
  if (server.lint)
    return (
      <StatusBadge kind="error">
        <Icon n="x" />
        {server.lint}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="synced" tip="st_synced">
      <Icon n="check" />
      {t('m.st.synced')}
    </StatusBadge>
  );
}

/** MCP servers of the registry, the adapters they are delivered to, and the status of each (apps/web `McpView`, servers half). */
export function McpServersCard({ data }: { data: McpData }) {
  const { t } = useI18n();
  const { adapters, servers } = data;
  const columns = useMemo<DataTableColumnDef<McpServerRow>[]>(
    () => [
      {
        id: 'server',
        accessorFn: (server) => server.id,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.mcp.server')}</DataTableColumnHeader>,
        cell: ({ row }) => (
          <>
            <b>{row.original.id}</b>
            {row.original.source ? (
              <>
                {' '}
                <Tag className="text-primary">{t('d.mcp.source')}</Tag>
              </>
            ) : null}
          </>
        ),
      },
      {
        id: 'transport',
        enableSorting: false,
        header: () => (
          <>
            {t('d.mcp.transport')}
            <Tip k="transport" />
          </>
        ),
        cell: ({ row }) => <Tip k={`transport_${row.original.transport}`}>{row.original.transport}</Tip>,
      },
      {
        id: 'command',
        enableSorting: false,
        header: () => t('d.mcp.command'),
        cell: ({ row }) => row.original.command,
        meta: { cellClassName: 'mono text-xs' },
      },
      {
        id: 'env',
        enableSorting: false,
        header: () => t('d.mcp.env'),
        cell: ({ row }) => (
          <>
            {row.original.env.length === 0 ? DASH : null}
            {row.original.env.map((name) => (
              <span key={name} className="mono mr-1 text-xs">{`\${env:${name}}`}</span>
            ))}
          </>
        ),
        meta: { cellClassName: 'text-muted-foreground' },
      },
      {
        id: 'profiles',
        enableSorting: false,
        header: () => t('d.mcp.profiles'),
        cell: ({ row }) => (
          <>
            {row.original.profiles.length === 0 ? <Tag>{DASH}</Tag> : null}
            {row.original.profiles.map((profile) => (
              <span key={profile}>
                <Tag>{profile}</Tag>{' '}
              </span>
            ))}
            {row.original.scopeUser ? <Tag>{t('d.mcp.scope_user')}</Tag> : null}
          </>
        ),
      },
      {
        id: 'delivery',
        enableSorting: false,
        header: () => (
          <>
            {t('d.mcp.delivery')}
            <Tip k="delivery" />
          </>
        ),
        cell: ({ row }) => (
          <span className="inline-flex gap-1">
            {adapters.map((adapter, index) => (
              <Badge key={adapter.id} variant={(row.original.delivery[index] ?? false) ? 'deviceOn' : 'deviceOff'} size="device">
                {adapter.short}
              </Badge>
            ))}
          </span>
        ),
      },
      { id: 'status', enableSorting: false, header: () => t('m.ws.c.status'), cell: ({ row }) => <ServerStatus server={row.original} /> },
    ],
    [t, adapters]
  );
  return (
    <Card size="flat" render={<section aria-labelledby="h-mcp" />} className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div>
          <h2 id="h-mcp" className="text-[15px] font-semibold">
            {t('d.mcp.servers')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('d.hint.mh.mcp')}</p>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {t('d.mcp.delivery')}:
          {adapters.map((adapter) => (
            <span key={adapter.id} className="contents">
              <Badge variant={adapter.on ? 'deviceOn' : 'deviceOff'} size="device">
                {adapter.short}
              </Badge>
              {adapter.name}{' '}
            </span>
          ))}
        </p>
      </div>
      <DataTable
        columns={columns}
        data={servers}
        getRowId={serverRowId}
        layout="auto"
        density="compact"
        rowClassName={serverRowClass}
        empty={<span className="block text-left">{t('d.mcp.servers_none')}</span>}
      />
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">{t('d.mcp.secrets')}</p>
    </Card>
  );
}
