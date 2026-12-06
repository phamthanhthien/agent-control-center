'use client';

import { useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Badge } from '@acc/ui/components/badge';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { HintLine } from '@/lib/i18n/use-i18n';
import { Icon } from '@/components/common/icon';
import { SoonButton } from '@/components/common/soon-button';
import { StatusBadge } from '@/components/common/status-badge';
import { StatusSwitch } from '@/components/common/status-switch';
import { Tip } from '@/components/common/tip';
import { Segmented } from '@/components/common/segmented';
import { HINTS } from '@/lib/i18n/integrations';
import type { McpData } from '@/lib/server/integrations';

function Sw({ label, initial }: { label: string; initial: boolean }) {
  const [on, setOn] = useState(initial);
  return <StatusSwitch checked={on} aria-label={label} onCheckedChange={setOn} />;
}

const TABS = ['All', 'Policy', 'Telemetry · P2'];

export function McpView({ data, section = 'mcp' }: { data: McpData; section?: 'mcp' | 'hooks' }) {
  const [tab, setTab] = useState(0);
  const { adapters, servers, hooks, hookAdapters, lint } = data;
  return (
    <div data-page="mcp" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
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
      </div>

      {section === 'mcp' && lint.length > 0 ? (
        <div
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
        </div>
      ) : null}

      {section === 'mcp' ? (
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">Enabled</TableHead>
                <TableHead>Server</TableHead>
                <TableHead>
                  Transport
                  <Tip k="transport" />
                </TableHead>
                <TableHead>Command / URL</TableHead>
                <TableHead>Env</TableHead>
                <TableHead>Profiles</TableHead>
                <TableHead>
                  Delivery
                  <Tip k="delivery" />
                </TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {servers.map((server) => (
                <TableRow key={server.id} className={`${server.enabled ? '' : 'text-muted-foreground'} hover:bg-accent/50`}>
                  <TableCell>
                    <Sw label={`Enable ${server.id}`} initial={server.enabled} />
                  </TableCell>
                  <TableCell>
                    <b>{server.id}</b>
                    {server.source ? (
                      <>
                        {' '}
                        <Tag className="text-primary">source of truth</Tag>
                      </>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Tip k={`transport_${server.transport}`}>{server.transport}</Tip>
                  </TableCell>
                  <TableCell className="mono text-xs">{server.command}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {server.env.length === 0 ? '—' : null}
                    {server.env.map((name) => (
                      <span key={name} className="env">{`\${env:${name}}`}</span>
                    ))}
                  </TableCell>
                  <TableCell>
                    {server.profiles.length === 0 ? <Tag>—</Tag> : null}
                    {server.profiles.map((profile) => (
                      <span key={profile}>
                        <Tag>{profile}</Tag>{' '}
                      </span>
                    ))}
                    {server.scopeUser ? <Tag>scope: user</Tag> : null}
                  </TableCell>
                  <TableCell>
                    <span className="inline-flex gap-1">
                      {adapters.map((adapter, index) => (
                        <Badge key={adapter.id} variant={(server.delivery[index] ?? false) ? 'deviceOn' : 'deviceOff'} size="device">
                          {adapter.short}
                        </Badge>
                      ))}
                    </span>
                  </TableCell>
                  <TableCell>
                    {!server.enabled ? (
                      <StatusBadge kind="disabled" tip="st_disabled">
                        <Icon n="minus" />
                        Disabled
                      </StatusBadge>
                    ) : server.lint ? (
                      <StatusBadge kind="error">
                        <Icon n="x" />
                        {server.lint}
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="synced" tip="st_synced">
                        <Icon n="check" />
                        Synced
                      </StatusBadge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {servers.length === 0 ? (
                <TableRow>
                  <TableCell className="text-muted-foreground" colSpan={8}>
                    No servers in registry/mcp/servers.yaml.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Secrets appear only as <span className="mono">{'${env:NAME}'}</span> references.
          </p>
        </Card>
      ) : null}

      {section === 'hooks' ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card size="flat" render={<section />} className="overflow-hidden xl:col-span-2" aria-labelledby="h-hk">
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
                onValueChange={(next) => setTab(Number(next))}
                options={TABS.map((label, index) => ({ value: String(index), label }))}
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-16">Enabled</TableHead>
                  <TableHead>Hook</TableHead>
                  <TableHead>Canonical event</TableHead>
                  <TableHead>
                    Native event per adapter
                    <Tip k="adapter" />
                  </TableHead>
                  <TableHead>Policy</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {hooks.map((hook) => (
                  <TableRow key={`${hook.name}:${hook.event}`} className="hover:bg-accent/50">
                    <TableCell>
                      <Sw label={`Enable ${hook.name}`} initial />
                    </TableCell>
                    <TableCell>
                      <b>{hook.name}</b>
                      <p className="mono text-xs text-muted-foreground">{hook.command}</p>
                    </TableCell>
                    <TableCell className="mono text-xs">{hook.canonical}</TableCell>
                    <TableCell className="text-xs">
                      <Tip k={`hook_${hook.event}`} as="span" className="mono">
                        {hook.event}
                      </Tip>
                    </TableCell>
                    <TableCell className="text-muted-foreground">—</TableCell>
                    <TableCell>
                      {hook.drift > 0 ? (
                        <StatusBadge kind="drift">
                          <Icon n="alert" />
                          Drift {hook.drift}
                        </StatusBadge>
                      ) : (
                        <StatusBadge kind="synced" tip="st_synced">
                          <Icon n="check" />
                          Synced
                        </StatusBadge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {hooks.length === 0 ? (
                  <TableRow>
                    <TableCell className="text-muted-foreground" colSpan={6}>
                      No hooks in registry/hooks/.
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
            <div className="flex items-start gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              <Icon n="alert" className="mt-0.5 text-drift" />
              <p>
                Codex hooks need a one-time trust in <span className="mono">/hooks</span> (trust is per hash). Kiro command hooks must not print to stdout on
                exit 0, it goes into the agent&apos;s context.
              </p>
            </div>
          </Card>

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
        </div>
      ) : null}
    </div>
  );
}
