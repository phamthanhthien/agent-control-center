import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tag } from '@/components/ui/tag';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { HintLine } from '@/hooks/useT';
import { Icon } from '@/components/common/Icon';
import { SectionMotion } from '@/components/common/SectionMotion';
import { SoonButton } from '@/components/common/SoonButton';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { Tip } from '@/components/common/Tip';
import { Segmented } from '@/components/common/Segmented';
import { HINTS } from '@/lib/i18n/integrations';
import type { McpData } from '@/services/api/types';

type ServerRow = McpData['servers'][number];
type HookRow = McpData['hooks'][number];
type Adapter = McpData['adapters'][number];

function Sw({ label, initial }: { label: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  return <StatusSwitch checked={on} aria-label={label} onCheckedChange={setOn} />;
}

const TABS = ['All', 'Policy', 'Telemetry Â· P2'];

function ServerStatus({ server }: { server: ServerRow }) {
  if (!server.enabled)
    return (
      <StatusBadge kind="disabled" tip="st_disabled">
        <Icon n="minus" />
        Disabled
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
      Synced
    </StatusBadge>
  );
}

/** Server columns; the Delivery column has one device badge per adapter, so the defs depend on `adapters`. */
function serverColumns(adapters: readonly Adapter[]): DataTableColumnDef<ServerRow>[] {
  return [
    {
      id: 'enabled',
      enableSorting: false,
      header: 'Enabled',
      cell: ({ row }) => <Sw label={`Enable ${row.original.id}`} initial={row.original.enabled} />,
      meta: { className: 'w-16' },
    },
    {
      id: 'server',
      accessorFn: (server) => server.id,
      header: ({ column }) => <DataTableColumnHeader column={column}>Server</DataTableColumnHeader>,
      cell: ({ row }) => (
        <>
          <b>{row.original.id}</b>
          {row.original.source ? (
            <>
              {' '}
              <Tag className="text-primary">source of truth</Tag>
            </>
          ) : null}
        </>
      ),
    },
    {
      id: 'transport',
      enableSorting: false,
      // The glossary tip is a button of its own, so this header stays plain (no sort button around it).
      header: () => (
        <>
          Transport
          <Tip k="transport" />
        </>
      ),
      cell: ({ row }) => <Tip k={`transport_${row.original.transport}`}>{row.original.transport}</Tip>,
    },
    {
      id: 'command',
      enableSorting: false,
      header: 'Command / URL',
      cell: ({ row }) => row.original.command,
      meta: { cellClassName: 'mono text-xs' },
    },
    {
      id: 'env',
      enableSorting: false,
      header: 'Env',
      cell: ({ row }) => (
        <>
          {row.original.env.length === 0 ? 'â€”' : null}
          {row.original.env.map((name) => (
            <span key={name} className="env">{`\${env:${name}}`}</span>
          ))}
        </>
      ),
      meta: { cellClassName: 'text-muted-foreground' },
    },
    {
      id: 'profiles',
      enableSorting: false,
      header: 'Profiles',
      cell: ({ row }) => (
        <>
          {row.original.profiles.length === 0 ? <Tag>â€”</Tag> : null}
          {row.original.profiles.map((profile) => (
            <span key={profile}>
              <Tag>{profile}</Tag>{' '}
            </span>
          ))}
          {row.original.scopeUser ? <Tag>scope: user</Tag> : null}
        </>
      ),
    },
    {
      id: 'delivery',
      enableSorting: false,
      header: () => (
        <>
          Delivery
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
    { id: 'status', enableSorting: false, header: 'Status', cell: ({ row }) => <ServerStatus server={row.original} /> },
  ];
}

const HOOK_COLUMNS: DataTableColumnDef<HookRow>[] = [
  {
    id: 'enabled',
    enableSorting: false,
    header: 'Enabled',
    cell: ({ row }) => <Sw label={`Enable ${row.original.name}`} initial />,
    meta: { className: 'w-16' },
  },
  {
    id: 'hook',
    accessorFn: (hook) => hook.name,
    header: ({ column }) => <DataTableColumnHeader column={column}>Hook</DataTableColumnHeader>,
    cell: ({ row }) => (
      <>
        <b>{row.original.name}</b>
        <p className="mono text-xs text-muted-foreground">{row.original.command}</p>
      </>
    ),
  },
  {
    id: 'canonical',
    accessorFn: (hook) => hook.canonical,
    header: ({ column }) => <DataTableColumnHeader column={column}>Canonical event</DataTableColumnHeader>,
    cell: ({ row }) => row.original.canonical,
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'native',
    enableSorting: false,
    header: () => (
      <>
        Native event per adapter
        <Tip k="adapter" />
      </>
    ),
    cell: ({ row }) => (
      <Tip k={`hook_${row.original.event}`} as="span" className="mono">
        {row.original.event}
      </Tip>
    ),
    meta: { cellClassName: 'text-xs' },
  },
  { id: 'policy', enableSorting: false, header: 'Policy', cell: () => 'â€”', meta: { cellClassName: 'text-muted-foreground' } },
  {
    id: 'status',
    enableSorting: false,
    header: 'Status',
    cell: ({ row }) =>
      row.original.drift > 0 ? (
        <StatusBadge kind="drift">
          <Icon n="alert" />
          Drift {row.original.drift}
        </StatusBadge>
      ) : (
        <StatusBadge kind="synced" tip="st_synced">
          <Icon n="check" />
          Synced
        </StatusBadge>
      ),
  },
];

export function McpView({ data, section = 'mcp' }: { data: McpData; section?: 'mcp' | 'hooks' }) {
  const [tab, setTab] = useState(0);
  const { adapters, servers, hooks, hookAdapters, lint } = data;
  const columns = useMemo(() => serverColumns(adapters), [adapters]);
  const showLint = section === 'mcp' && lint.length > 0;
  // The lint banner takes a step only when it shows, so the sections below keep a 40ms rhythm.
  const next = showLint ? 2 : 1;
  return (
    <div data-page="mcp" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0} className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">{section === 'hooks' ? 'Hooks' : 'MCP servers'}</h1>
          <p className="text-[13px] text-muted-foreground">
            Shared server config and hook policy rendered per adapter. Source: <span className="mono">registry/mcp/servers.yaml</span>,{' '}
            <span className="mono">registry/hooks/</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc mcp sync</span>
          <Button type="button" variant="secondary">
            <Icon n="refresh" />
            Preview sync
          </Button>
          <SoonButton hint="Coming later: servers are defined in registry/mcp/servers.yaml">
            <Icon n="plus" />
            Add server<Tag className="ml-1">Coming later</Tag>
          </SoonButton>
        </div>
      </SectionMotion>

      {showLint ? (
        <SectionMotion
          index={1}
          className="flex items-start gap-3 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-error"
          style={{ borderColor: 'color-mix(in oklab,var(--c) 35%,transparent)', background: 'color-mix(in oklab,var(--c) 10%,transparent)' }}
          role="alert"
        >
          <Icon n="x" className="mt-0.5 size-5" />
          <div className="flex-1 text-[13px]">
            <p>
              <b>
                acc lint: {lint.length} problem{lint.length === 1 ? '' : 's'}
              </b>
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
              {lint.map((issue) => (
                <li key={`${issue.file}:${issue.message}`}>
                  <span className="mono">{issue.file}</span>: {issue.message}
                </li>
              ))}
            </ul>
          </div>
          <Button type="button" variant="secondary">
            Show in lint
          </Button>
        </SectionMotion>
      ) : null}

      {section === 'mcp' ? (
        <SectionMotion index={next}>
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-mcp">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-mcp" className="text-[15px] font-semibold">
                  MCP servers
                </h2>
                <HintLine t={HINTS['mh.mcp']} />
              </div>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                Delivery:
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
              layout="auto"
              columns={columns}
              data={servers}
              getRowId={(server) => server.id}
              rowClassName={(server) => `${server.enabled ? '' : 'text-muted-foreground'} hover:bg-accent/50`}
              empty="No servers in registry/mcp/servers.yaml."
            />
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              Secrets appear only as <span className="mono">{'${env:NAME}'}</span> references.
            </p>
          </Card>
        </SectionMotion>
      ) : null}

      {section === 'hooks' ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <SectionMotion index={next} className="min-w-0 xl:col-span-2">
            <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-hk">
              <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
                <div>
                  <h2 id="h-hk" className="text-[15px] font-semibold">
                    Hooks
                    <Tip k="hooks" />
                  </h2>
                  <HintLine t={HINTS['mh.hk']} />
                </div>
                <Segmented
                  role="tablist"
                  value={String(tab)}
                  onValueChange={(value) => setTab(Number(value))}
                  options={TABS.map((label, index) => ({ value: String(index), label }))}
                />
              </div>
              <DataTable
                layout="auto"
                columns={HOOK_COLUMNS}
                data={hooks}
                getRowId={(hook) => `${hook.name}:${hook.event}`}
                rowClassName="hover:bg-accent/50"
                empty="No hooks in registry/hooks/."
              />
              <div className="flex items-start gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
                <Icon n="alert" className="mt-0.5 text-drift" />
                <p>
                  Codex hooks need a one-time trust in <span className="mono">/hooks</span> (trust is per hash). Kiro command hooks must not print to stdout on
                  exit 0, it goes into the agent&apos;s context.
                </p>
              </div>
            </Card>
          </SectionMotion>

          <SectionMotion index={next + 1} className="min-w-0">
            <Card size="flat" render={<section />} aria-labelledby="h-ad">
              <div className="border-b px-4 py-3">
                <h2 id="h-ad" className="text-[15px] font-semibold">
                  Hook delivery by adapter
                </h2>
                <HintLine t={HINTS['mh.ad']} />
              </div>
              <ul className="divide-y text-[13px]">
                {hookAdapters.map((adapter) => (
                  <li key={adapter.name} className={`flex items-center gap-3 px-4 py-3 ${adapter.on ? '' : 'text-muted-foreground'}`.trim()}>
                    <Badge variant={adapter.on ? 'deviceOn' : 'deviceOff'} size="device">
                      {adapter.short}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{adapter.name}</p>
                      <p className={`mono truncate text-xs ${adapter.on ? 'text-muted-foreground' : ''}`.trim()}>{adapter.path}</p>
                    </div>
                    {!adapter.on ? (
                      <StatusBadge kind="disabled" tip="st_disabled">
                        <Icon n="minus" />
                        Disabled
                      </StatusBadge>
                    ) : adapter.drift > 0 ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        {adapter.drift} drift
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        {adapter.hooks} hooks
                      </StatusBadge>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </SectionMotion>
        </div>
      ) : null}
    </div>
  );
}
