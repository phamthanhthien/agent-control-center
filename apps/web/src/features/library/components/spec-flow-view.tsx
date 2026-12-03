'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tag } from '@acc/ui/components/tag';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { StatusBadge } from '@/components/common/status-badge';
import { StatusSwitch } from '@/components/common/status-switch';
import { assignSpecAgent, resetSpecNodeSwitch, setSpecNodeSwitch, type FlowActionResult } from '@/features/library/server/actions';
import type { SpecFlowPageData } from '@/features/library/server/speckit-flow';

type Row = SpecFlowPageData['flow']['rows'][number];

const AGENT_LABEL: Record<string, string> = { kiro: 'Kiro', cursor: 'Cursor', claude: 'Claude Code', codex: 'Codex' };

function StatusChip({ row }: { row: Row }) {
  if (!row.enabled) return <StatusBadge kind="disabled">off</StatusBadge>;
  if (row.status === 'done') return <StatusBadge kind="synced">done</StatusBadge>;
  if (row.status === 'running') return <StatusBadge kind="running">running</StatusBadge>;
  if (row.status === 'not_started') return <StatusBadge kind="disabled">not started</StatusBadge>;
  return null;
}

function sourceLabel(row: Row): string {
  return row.source === 'override' ? 'this spec' : row.source === 'default' ? 'default' : 'not set (on)';
}

function NodeRow({
  row,
  data,
  next,
  busy,
  run,
}: {
  row: Row;
  data: SpecFlowPageData;
  next: boolean;
  busy: boolean;
  run: (action: () => Promise<FlowActionResult>) => void;
}) {
  const base = { workspaceId: data.workspaceId, featureId: data.featureId, nodeKey: row.key };
  if (row.kind === 'gate') {
    return (
      <li className="flex items-center gap-2 pl-6 text-xs text-muted-foreground" data-node-kind="gate">
        <Icon n="shield" className="size-3.5" />
        <span className="font-medium text-foreground">needs approval</span>
        <span className="min-w-0 truncate" title={row.message}>
          {row.label}
          {row.message ? ` · ${row.message}` : ''}
        </span>
      </li>
    );
  }
  const core = row.kind === 'core';
  return (
    <li
      className={`rounded-lg border px-3 py-2.5 ${core ? 'bg-card' : 'ml-6 border-dashed bg-muted/30'} ${row.enabled ? '' : 'opacity-70'} ${next ? 'ring-1 ring-primary/50' : ''}`}
      data-node-kind={row.kind}
      data-node-key={row.key}
      data-enabled={row.enabled}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className={`flex flex-wrap items-center gap-2 text-[13px] ${core ? 'font-semibold' : ''}`}>
            <span className="mono">{row.kind === 'hook' ? row.extension : row.label}</span>
            {row.kind === 'hook' ? (
              <Tag>
                {row.side} {row.anchor}
              </Tag>
            ) : null}
            {row.kind === 'extra' ? <Tag>workflow step</Tag> : null}
            {next ? <Tag active>next</Tag> : null}
          </p>
          {row.command && row.kind !== 'core' ? <p className="mono truncate text-xs text-muted-foreground">{row.command}</p> : null}
          {row.description ? (
            <p className="truncate text-xs text-muted-foreground" title={row.description}>
              {row.description}
            </p>
          ) : null}
          {row.hookNote ? <p className="text-xs text-muted-foreground">Also a Spec Kit hook ({row.hookNote}); shown once, here.</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip row={row} />
          {row.kind === 'hook' ? (
            <>
              <span title="Read from .specify/extensions.yml. ACC does not change it.">
                <StatusBadge kind={row.specKitEnabled ? 'synced' : 'disabled'}>Spec Kit {row.specKitEnabled ? 'enabled' : 'disabled'}</StatusBadge>
              </span>
              <Tag>{row.optional ? 'optional' : 'required'}</Tag>
            </>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <label className="flex items-center gap-2">
          <StatusSwitch
            aria-label={`${row.label} on for this spec`}
            checked={row.enabled}
            disabled={busy}
            onCheckedChange={(next: boolean) => run(() => setSpecNodeSwitch({ ...base, enabled: next }))}
          />
          <span>
            ACC: {row.enabled ? 'use' : 'skip'} · {sourceLabel(row)}
          </span>
        </label>
        {row.hasOverride ? (
          <Button size="compact" variant="outline" disabled={busy} onClick={() => run(() => resetSpecNodeSwitch(base))}>
            Use default
          </Button>
        ) : null}
        <span className="flex items-center gap-1.5">
          Seen:
          {row.observed.length > 0 ? row.observed.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          Agent{row.assigned.source === 'flow' ? ' (from flow)' : ''}:
          <FormSelect
            size="sm"
            allowEmpty
            emptyLabel={
              row.assigned.source === 'flow' && row.assigned.agent ? `${AGENT_LABEL[row.assigned.agent] ?? row.assigned.agent} (flow)` : 'not assigned'
            }
            aria-label={`Agent for ${row.label}`}
            triggerClassName="w-36"
            disabled={busy}
            value={row.assigned.source === 'step' ? (row.assigned.agent ?? '') : ''}
            onValueChange={(value) => run(() => assignSpecAgent({ ...base, agent: value === '' ? null : value }))}
            options={data.agents.map((id) => ({ value: id, label: AGENT_LABEL[id] ?? id }))}
          />
        </span>
      </div>
    </li>
  );
}

/** Library › Spec Kit › one spec: the fixed flow with ACC's switches and agents on the left, the chat (passed in) on the right. */
export function SpecFlowView({ data, chat }: { data: SpecFlowPageData; chat: ReactNode }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const { flow } = data;
  const run = (action: () => Promise<FlowActionResult>) => {
    setNote('');
    start(async () => {
      const result = await action();
      if (!result.ok) setNote(result.message);
      router.refresh();
    });
  };
  const next = flow.nextRequired ? flow.rows.find((row) => row.key === flow.nextRequired) : null;
  return (
    <div data-page="spec-flow" className="mx-auto grid max-w-[1440px] gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-3" aria-label="Spec Kit flow">
        <div className="card space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold">{flow.feature?.name ?? data.featureId}</h1>
              <p className="mono text-xs text-muted-foreground">
                <R kind="repo">{data.workspaceId}</R> · specs/{data.featureId}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {flow.feature ? (
                <StatusBadge kind={flow.feature.stage === 'done' ? 'synced' : 'running'}>
                  {flow.feature.stage === 'done' ? 'done' : `stage: ${flow.feature.stage}`}
                </StatusBadge>
              ) : (
                <StatusBadge kind="disabled">no Spec Kit file yet</StatusBadge>
              )}
              {flow.feature ? (
                <span className="mono text-xs text-muted-foreground tabular-nums">
                  tasks {flow.feature.tasksDone} / {flow.feature.tasksTotal || '—'}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
            <span>
              Next required step: <span className="mono font-medium text-foreground">{next ? next.label : 'none'}</span>
            </span>
            <span className="flex items-center gap-1.5">
              Seen on this spec:
              {flow.observedFlow.length > 0 ? flow.observedFlow.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
            </span>
            <span className="ml-auto flex items-center gap-1.5">
              Agent for the whole flow:
              <FormSelect
                size="sm"
                allowEmpty
                emptyLabel="not assigned"
                aria-label="Agent for the whole flow"
                triggerClassName="w-36"
                disabled={pending}
                value={flow.flowAssignment.agent ?? ''}
                onValueChange={(value) =>
                  run(() => assignSpecAgent({ workspaceId: data.workspaceId, featureId: data.featureId, nodeKey: '', agent: value === '' ? null : value }))
                }
                options={data.agents.map((id) => ({ value: id, label: AGENT_LABEL[id] ?? id }))}
              />
            </span>
          </div>
          {flow.skipClarify ? (
            <p className="text-xs text-muted-foreground">
              Clarify has no Clarifications section in spec.md. ACC leaves the step on; switch it off below if this spec does not need it.
            </p>
          ) : null}
          {flow.workflow ? (
            <p className="text-xs text-muted-foreground">
              Workflow steps come from <span className="mono">{flow.workflow.id}</span> ({flow.workflow.name}). Extensions come from{' '}
              <span className="mono">.specify/extensions.yml</span>.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Extensions come from <span className="mono">.specify/extensions.yml</span>. The order of the six steps is fixed.
            </p>
          )}
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            Switching a step off only makes ACC leave it out of the progress and out of what it tells the agent in the chat. The Spec Kit command still runs if
            you call it. Nothing is written to <span className="mono">.specify/</span> or <span className="mono">specs/</span>. Assigning an agent does not
            start it.
          </p>
          {note ? (
            <p className="text-xs text-destructive" role="alert">
              {note}
            </p>
          ) : null}
        </div>
        <ol className="space-y-2" aria-label="Flow steps">
          {flow.rows.map((row) => (
            <NodeRow key={row.key} row={row} data={data} next={row.key === flow.nextRequired} busy={pending} run={run} />
          ))}
        </ol>
      </section>
      <section className="min-w-0 xl:sticky xl:top-4 xl:self-start" aria-label="Chat with an agent">
        {chat}
      </section>
    </div>
  );
}
