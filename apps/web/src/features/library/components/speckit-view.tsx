'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Confirm } from '@/components/common/confirm';
import { Icon } from '@/components/common/icon';
import { StatusBadge } from '@/components/common/status-badge';
import { R } from '@/components/common/redact';
import { installSpeckit, type ActionResult } from '@/lib/server/actions';
import { Progress } from '@acc/ui/components/progress';
import { Card } from '@acc/ui/components/card';
import type { SpeckitData } from '@/lib/server/integrations';

/** Same order as the dots of `SpeckitSpecRow.phases` (`SPEC_STAGES` of @acc/core). */
const SPEC_STAGES = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done'] as const;

export function SpeckitView({ data }: { data: SpeckitData }) {
  const router = useRouter();
  const installed = data.workspaces.filter((ws) => ws.installed);
  const present = data.constitutions.filter((c) => c.status === 'present').length;
  const none = data.constitutions.filter((c) => c.status === 'none').length;
  const total = data.workspaces.length;
  const update = async (): Promise<ActionResult> => {
    const results: ActionResult[] = [];
    for (const ws of installed) results.push(await installSpeckit(ws.id));
    return { ok: results.every((r) => r.ok), message: results.map((r) => r.message).join('\n') || 'No workspace has Spec Kit installed.' };
  };
  return (
    <div data-page="speckit" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Preset</h1>
          <p className="text-[13px] text-muted-foreground">
            Spec-driven development status across workspaces. Spec Kit owns its files; ACC installs, tracks versions and shows progress. See also{' '}
            <Link href="/sessions" className="text-primary hover:underline">
              Sessions
            </Link>
            .
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc speckit status</span>
          <Button type="button" variant="secondary" onClick={() => router.refresh()}>
            <Icon n="refresh" />
            Re-check
          </Button>
          <Confirm
            k="speckitUpdate"
            vars={{ preset: `registry/speckit/${data.presetName}`, presetVersion: null, workspaces: installed.length }}
            cli="acc speckit install"
            action={update}
            trigger={
              <Button type="button" variant="default">
                <Icon n="download" />
                Update preset
              </Button>
            }
          />
        </div>
      </div>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Versions">
        <Card size="flat" className="p-4">
          <p className="lbl">specify CLI</p>
          <p className="mono mt-1 text-2xl font-semibold">{data.specifyVersion?.replace(/^specify\s+/i, '') ?? '—'}</p>
          {data.specifyVersion ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-synced">
              <Icon n="check" />
              Installed
            </p>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-xs text-drift">
              <Icon n="alert" />
              Not installed
            </p>
          )}
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">
            Preset <span className="mono normal-case">{data.presetName}</span>
          </p>
          <p className="mono mt-1 text-2xl font-semibold">—</p>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            {data.presetFiles} file{data.presetFiles === 1 ? '' : 's'} in registry/speckit/preset
          </p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">Integrations in use</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {data.integrationsInUse.length}
            <span className="text-base font-normal text-muted-foreground"> / {data.integrationTotal}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{data.integrationsInUse.join(', ') || '—'}</p>
        </Card>
        <Card size="flat" className="p-4">
          <p className="lbl">Constitution</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {present}
            <span className="text-base font-normal text-muted-foreground"> / {total} ok</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {none} workspace{none === 1 ? '' : 's'} {none === 1 ? 'has' : 'have'} none yet
          </p>
        </Card>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-int">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-int" className="text-[15px] font-semibold">
              Integrations per workspace
            </h2>
            <span className="text-xs text-muted-foreground">Key = adapter&apos;s Spec Kit key</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Workspace</TableHead>
                <TableHead>Integrations</TableHead>
                <TableHead>Preset</TableHead>
                <TableHead>Files</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.workspaces.map((ws) => (
                <TableRow key={ws.id} className={`${ws.pathMissing ? 'opacity-80' : ''} hover:bg-accent/50`}>
                  <TableCell className="mono">
                    <R>{ws.id}</R>
                  </TableCell>
                  {ws.installed ? (
                    <>
                      <TableCell>
                        <span className="flex gap-1">
                          {ws.integrations.length === 0 ? <span className="text-xs text-muted-foreground">—</span> : null}
                          {ws.integrations.map((key) => (
                            <Tag key={key} className="mono">
                              {key}
                            </Tag>
                          ))}
                        </span>
                      </TableCell>
                      <TableCell className="mono text-xs">{ws.preset ?? '—'}</TableCell>
                      <TableCell>
                        <StatusBadge kind="disabled" title="Written by Spec Kit, not by ACC">
                          <Icon n="minus" />
                          Spec Kit owns
                        </StatusBadge>
                      </TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell className="text-xs text-muted-foreground">—</TableCell>
                      <TableCell className="text-xs text-muted-foreground">not installed</TableCell>
                      <TableCell>
                        {ws.pathMissing ? (
                          <StatusBadge kind="error">
                            <Icon n="x" />
                            Path missing
                          </StatusBadge>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </>
                  )}
                </TableRow>
              ))}
              {total === 0 ? (
                <TableRow>
                  <TableCell className="text-muted-foreground" colSpan={4}>
                    No repositories yet. Run acc sync in a repo.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            Spec Kit files such as <span className="mono">.specify/</span> are shown as foreign: ACC never rewrites them and does not count them as drift.
          </p>
        </Card>

        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-con">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-con" className="text-[15px] font-semibold">
              Constitution
            </h2>
            <span className="mono text-xs text-muted-foreground">.specify/memory/constitution.md</span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Workspace</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Last amended</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.constitutions.map((c) => (
                <TableRow key={c.id} className="hover:bg-accent/50">
                  <TableCell className="mono">
                    <R>{c.id}</R>
                  </TableCell>
                  <TableCell className={`mono ${c.version ? '' : 'text-muted-foreground'}`.trim()}>{c.version ?? '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{c.amended ?? '—'}</TableCell>
                  <TableCell>
                    {c.status === 'present' ? (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        Present
                      </StatusBadge>
                    ) : c.status === 'behind' ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        Behind {c.latest}
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="disabled">
                        <Icon n="minus" />
                        None
                      </StatusBadge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {total === 0 ? (
                <TableRow>
                  <TableCell className="text-muted-foreground" colSpan={4}>
                    No repositories yet. Run acc sync in a repo.
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
          <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            Run <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">/speckit.constitution</span> in the agent to create or amend.
            ACC only reads it.
          </div>
        </Card>
      </div>

      <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-spec">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-spec" className="text-[15px] font-semibold">
            Specs in progress
          </h2>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <i className="ph d" />
              done
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="ph r" />
              running
            </span>
            <span className="inline-flex items-center gap-1">
              <i className="ph" />
              not started
            </span>
            <span className="hidden md:inline">Phases: specify · clarify · plan · tasks · implement · converge · done</span>
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              <TableHead>Spec</TableHead>
              <TableHead>Phases</TableHead>
              <TableHead className="w-56">Tasks</TableHead>
              <TableHead>Agent</TableHead>
              <TableHead>Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.specs.map((spec) => (
              <TableRow key={`${spec.workspace}/${spec.name}`} className="hover:bg-accent/50">
                <TableCell className="mono">
                  <R>{spec.workspace}</R>
                </TableCell>
                <TableCell>
                  <Link
                    href={`/library/speckit/specs/${encodeURIComponent(spec.workspace)}/${encodeURIComponent(spec.name)}`}
                    className="mono text-xs text-primary hover:underline"
                  >
                    specs/{spec.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    {spec.phases.map((phase, index) => (
                      <i key={index} className={`ph ${phase}`.trim()} title={SPEC_STAGES[index]} />
                    ))}
                    {spec.skipClarify ? <Tag title="The spec went past clarify and spec.md has no Clarifications section">clarify skipped</Tag> : null}
                  </span>
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Progress value={spec.total ? Math.round((spec.done / spec.total) * 100) : 0} className="w-32 gap-0" />
                    <span className="mono text-xs tabular-nums">
                      {spec.done} / {spec.total || '—'}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {spec.agent ? (
                    <Tag title={spec.agent.source === 'assigned' ? 'Assigned to the flow' : 'Tool of the latest linked session'}>{spec.agent.id}</Tag>
                  ) : (
                    '—'
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground">{spec.updated}</TableCell>
              </TableRow>
            ))}
            {data.specs.length === 0 ? (
              <TableRow>
                <TableCell className="text-muted-foreground" colSpan={6}>
                  No specs/* folders found in the registered workspaces.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Progress is read from <span className="mono">specs/*</span> on disk (files present, task checkboxes).
        </p>
      </Card>
    </div>
  );
}
