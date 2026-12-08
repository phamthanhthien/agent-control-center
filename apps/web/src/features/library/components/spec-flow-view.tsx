'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition, type ReactNode } from 'react';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import { Progress } from '@acc/ui/components/progress';
import { Tag } from '@acc/ui/components/tag';
import { Card } from '@acc/ui/components/card';
import { cn } from '@acc/ui/lib/utils';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { StatusBadge } from '@/components/common/status-badge';
import { StatusSwitch } from '@/components/common/status-switch';
import { useEnabledAgents } from '@/components/layout/enabled-agents';
import { targetOfAgent } from '@/lib/agents';
import { assignSpecAgent, resetSpecNodeSwitch, setSpecNodeSwitch, type FlowActionResult } from '@/features/library/server/actions';
import type { SpecFlowPageData } from '@/features/library/server/speckit-flow';
import {
  countHooks,
  groupFlowRows,
  stepperState,
  switchOrigin,
  taskPercent,
  type FlowRowData,
  type StepGroup,
  type StepperState,
} from '@/features/library/lib/spec-flow-layout';

type Row = FlowRowData;
type Run = (action: () => Promise<FlowActionResult>) => void;

const AGENT_LABEL: Record<string, string> = { kiro: 'Kiro', cursor: 'Cursor', claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes Agent' };

/** An option label: the agent's name, with "(untested)" when its ACP adapter has not run against the real tool yet. */
function agentOptionLabel(id: string, untested: readonly string[]): string {
  return `${AGENT_LABEL[id] ?? id}${untested.includes(id) ? ' (untested)' : ''}`;
}

/** The agents a step or the flow can be given: the ones that are switched on, plus the one already assigned. */
function useFlowAgents(all: readonly string[], assigned?: string | null): string[] {
  const enabled = useEnabledAgents();
  return all.filter((id) => enabled.has(targetOfAgent(id)) || id === assigned);
}

function StatusChip({ row }: { row: Row }) {
  if (!row.enabled) return <StatusBadge kind="disabled">off</StatusBadge>;
  if (row.status === 'done') return <StatusBadge kind="synced">done</StatusBadge>;
  if (row.status === 'running') return <StatusBadge kind="running">running</StatusBadge>;
  if (row.status === 'not_started') return <StatusBadge kind="disabled">not started</StatusBadge>;
  return null;
}

const STATE_LABEL: Record<StepperState, string> = { done: 'done', running: 'running', next: 'next', off: 'off', todo: 'to do' };
const STATE_STYLE: Record<StepperState, string> = {
  done: 'border-synced bg-synced text-background',
  running: 'border-running bg-running text-background',
  next: 'border-primary bg-background text-primary ring-2 ring-primary/30',
  off: 'border-dashed bg-muted text-muted-foreground',
  todo: 'bg-background text-muted-foreground',
};

/** A step's switch, the origin of its value and "Use default", shared by core rows and hook rows. */
function SwitchCell({
  row,
  base,
  busy,
  run,
  compact,
}: {
  row: Row;
  base: { workspaceId: string; featureId: string; nodeKey: string };
  busy: boolean;
  run: Run;
  /** Collapsed step rows keep to one line: the origin text moves to the detail and stays in the tooltip. */
  compact?: boolean;
}) {
  return (
    <span
      className="flex items-center gap-1.5"
      title={compact ? `${switchOrigin(row)}. ACC: ${row.enabled ? 'use' : 'skip'} this step` : `ACC: ${row.enabled ? 'use' : 'skip'} this step`}
    >
      <StatusSwitch
        aria-label={`${row.label} on for this spec`}
        checked={row.enabled}
        disabled={busy}
        onCheckedChange={(next: boolean) => run(() => setSpecNodeSwitch({ ...base, enabled: next }))}
      />
      {compact ? null : (
        <span className="text-[11px] whitespace-nowrap text-muted-foreground" data-switch-origin={row.source}>
          {switchOrigin(row)}
        </span>
      )}
    </span>
  );
}

function AgentCell({
  row,
  data,
  base,
  busy,
  run,
  triggerClassName = 'w-32',
}: {
  triggerClassName?: string;
  row: Row;
  data: SpecFlowPageData;
  base: { workspaceId: string; featureId: string; nodeKey: string };
  busy: boolean;
  run: Run;
}) {
  const agents = useFlowAgents(data.agents, row.assigned.agent);
  return (
    <FormSelect
      size="sm"
      allowEmpty
      emptyLabel={row.assigned.source === 'flow' && row.assigned.agent ? `${AGENT_LABEL[row.assigned.agent] ?? row.assigned.agent} (flow)` : 'no agent'}
      aria-label={`Agent for ${row.label}`}
      triggerClassName={triggerClassName}
      disabled={busy}
      value={row.assigned.source === 'step' ? (row.assigned.agent ?? '') : ''}
      onValueChange={(value) => run(() => assignSpecAgent({ ...base, agent: value === '' ? null : value }))}
      options={agents.map((id) => ({ value: id, label: agentOptionLabel(id, data.untestedAgents) }))}
    />
  );
}

function SeenTools({ row }: { row: Row }) {
  return (
    <span className="flex items-center gap-1.5">
      Seen:
      {row.observed.length > 0 ? row.observed.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
    </span>
  );
}

/** A hook, workflow step or gate, nested in the detail of the core step it hangs on. */
function NestedRow({ row, data, busy, run }: { row: Row; data: SpecFlowPageData; busy: boolean; run: Run }) {
  const base = { workspaceId: data.workspaceId, featureId: data.featureId, nodeKey: row.key };
  if (row.kind === 'gate') {
    return (
      <li className="flex items-center gap-2 text-xs text-muted-foreground" data-node-kind="gate">
        <Icon n="shield" className="size-3.5" />
        <span className="font-medium text-foreground">needs approval</span>
        <span className="min-w-0 truncate" title={row.message}>
          {row.label}
          {row.message ? ` · ${row.message}` : ''}
        </span>
      </li>
    );
  }
  return (
    <li
      className={cn('rounded-md border border-dashed bg-muted/30 px-2.5 py-2', !row.enabled && 'opacity-70')}
      data-node-kind={row.kind}
      data-node-key={row.key}
      data-enabled={row.enabled}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="mono min-w-0 flex-1 truncate text-[13px]">{row.kind === 'hook' ? row.extension : row.label}</span>
        {row.kind === 'hook' ? (
          <Tag>
            {row.side} {row.anchor}
          </Tag>
        ) : (
          <Tag>workflow step</Tag>
        )}
        <StatusChip row={row} />
        <SwitchCell row={row} base={base} busy={busy} run={run} />
        <AgentCell row={row} data={data} base={base} busy={busy} run={run} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {row.command ? <span className="mono truncate">{row.command}</span> : null}
        {row.kind === 'hook' ? (
          <>
            <span title="Read from .specify/extensions.yml. ACC does not change it.">
              <StatusBadge kind={row.specKitEnabled ? 'synced' : 'disabled'}>Spec Kit {row.specKitEnabled ? 'enabled' : 'disabled'}</StatusBadge>
            </span>
            <Tag>{row.optional ? 'optional' : 'required'}</Tag>
          </>
        ) : null}
        {row.description ? (
          <span className="min-w-0 truncate" title={row.description}>
            {row.description}
          </span>
        ) : null}
        {row.hookNote ? <span>Also a Spec Kit hook ({row.hookNote}); shown once, here.</span> : null}
        <SeenTools row={row} />
        {row.hasOverride ? (
          <Button size="compact" variant="outline" disabled={busy} onClick={() => run(() => resetSpecNodeSwitch(base))}>
            Use default
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** One core step: a single line (name, status, hooks count, switch, agent) and a closed detail with the rest. */
function StepRow({
  group,
  data,
  next,
  open,
  onOpenChange,
  busy,
  run,
}: {
  group: StepGroup;
  data: SpecFlowPageData;
  next: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  run: Run;
}) {
  const row = group.core;
  const base = { workspaceId: data.workspaceId, featureId: data.featureId, nodeKey: row.key };
  const hooks = countHooks(group);
  return (
    <li
      id={`step-${row.key}`}
      className={cn('scroll-mt-3 rounded-lg border bg-card', !row.enabled && 'opacity-70', next && 'ring-1 ring-primary/50')}
      data-node-kind="core"
      data-node-key={row.key}
      data-enabled={row.enabled}
    >
      <Collapsible open={open} onOpenChange={onOpenChange}>
        <div className="flex flex-nowrap items-center gap-2 px-2.5 py-1.5" data-step-line>
          <CollapsibleTrigger
            className="group/trigger flex min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`${row.label} details`}
          >
            <Icon n="chev" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open/trigger:rotate-90" />
            <span className="mono min-w-0 truncate text-[13px] font-semibold" title={row.label}>
              {row.label}
            </span>
            {next ? <Tag active>next</Tag> : null}
          </CollapsibleTrigger>
          <span className="flex shrink-0 items-center gap-2 [&>*]:shrink-0">
            <StatusChip row={row} />
            {hooks > 0 ? <span className="text-xs whitespace-nowrap text-muted-foreground">{hooks === 1 ? '1 hook' : `${hooks} hooks`}</span> : null}
            <SwitchCell row={row} base={base} busy={busy} run={run} compact />
            <AgentCell row={row} data={data} base={base} busy={busy} run={run} triggerClassName="w-24 min-w-0" />
          </span>
        </div>
        <CollapsibleContent keepMounted>
          <div className="space-y-2 border-t px-2.5 py-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {row.command ? <span className="mono">{row.command}</span> : null}
              <span data-switch-origin={row.source}>Switch: {switchOrigin(row)}</span>
              <SeenTools row={row} />
              {row.hasOverride ? (
                <Button size="compact" variant="outline" disabled={busy} onClick={() => run(() => resetSpecNodeSwitch(base))}>
                  Use default
                </Button>
              ) : null}
            </div>
            {group.nested.length > 0 ? (
              <ul className="space-y-1.5" aria-label={`Hooks of ${row.label}`}>
                {group.nested.map((nested) => (
                  <NestedRow key={nested.key} row={nested} data={data} busy={busy} run={run} />
                ))}
              </ul>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

/** The core steps in one row, with their state at a glance. A click opens that step's row. */
function Stepper({ groups, nextRequired, done, onPick }: { groups: StepGroup[]; nextRequired: string | null; done: boolean; onPick: (key: string) => void }) {
  return (
    <ol className="flex items-start gap-0 overflow-x-auto pb-0.5" aria-label="Flow progress" data-stepper>
      {groups.map(({ core }) => {
        const state = stepperState(core, nextRequired);
        return (
          <li key={core.key} className="flex min-w-0 flex-1 items-center" data-step={core.key} data-step-state={state}>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onPick(core.key)}
              className="h-auto min-w-0 flex-1 flex-col items-center gap-1 rounded-md px-1 py-0.5 font-normal hover:bg-transparent"
              aria-label={`${core.label}: ${STATE_LABEL[state]}`}
              title={`${core.label}: ${STATE_LABEL[state]}`}
            >
              <span className={cn('grid size-5 place-items-center rounded-full border text-[10px] font-semibold', STATE_STYLE[state])}>
                {state === 'done' ? (
                  <Icon n="check" className="size-3" />
                ) : state === 'off' ? (
                  '–'
                ) : state === 'running' ? (
                  <span className="size-1.5 rounded-full bg-background" />
                ) : (
                  ''
                )}
              </span>
              <span
                className={cn(
                  'mono max-w-full text-[10px] tracking-tight',
                  state === 'next' || state === 'running' ? 'font-semibold text-foreground' : 'text-muted-foreground'
                )}
              >
                {core.label}
              </span>
            </Button>
            <span className="mt-2.5 -ml-1 h-px w-3 shrink-0 self-start bg-border" aria-hidden />
          </li>
        );
      })}
      <li className="flex min-w-0 flex-1 flex-col items-center gap-1 px-1 py-0.5" data-step="done" data-step-state={done ? 'done' : 'todo'}>
        <span className={cn('grid size-5 place-items-center rounded-full border', done ? STATE_STYLE.done : STATE_STYLE.todo)}>
          {done ? <Icon n="check" className="size-3" /> : null}
        </span>
        <span className={cn('mono text-[11px]', done ? 'font-semibold text-foreground' : 'text-muted-foreground')}>done</span>
      </li>
    </ol>
  );
}

/** Library › Spec Kit › one spec: the fixed flow with ACC's switches and agents on the left, the chat (passed in) on the right. */
export function SpecFlowView({ data, chat }: { data: SpecFlowPageData; chat: ReactNode }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const { flow } = data;
  const flowAgents = useFlowAgents(data.agents, flow.flowAssignment.agent);
  const groups = groupFlowRows(flow.rows);
  const next = flow.nextRequired ? flow.rows.find((row) => row.key === flow.nextRequired) : null;
  // Closed by default, except the next required step.
  const [open, setOpen] = useState<Record<string, boolean>>(() => (flow.nextRequired ? { [flow.nextRequired]: true } : {}));
  const run: Run = (action) => {
    setNote('');
    start(async () => {
      const result = await action();
      if (!result.ok) setNote(result.message);
      router.refresh();
    });
  };
  const pick = useCallback((key: string) => {
    setOpen((current) => ({ ...current, [key]: true }));
    requestAnimationFrame(() =>
      document
        .getElementById(`step-${key}`)
        ?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    );
  }, []);
  const feature = flow.feature;
  return (
    <div data-page="spec-flow" className="mx-auto grid max-w-[1440px] gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <section className="min-w-0 space-y-2.5" aria-label="Spec Kit flow">
        <Card size="flat" className="space-y-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold">{feature?.name ?? data.featureId}</h1>
              <p className="mono truncate text-xs text-muted-foreground">
                <R kind="repo">{data.workspaceId}</R> · specs/{data.featureId}
              </p>
            </div>
            {feature ? (
              <StatusBadge kind={feature.stage === 'done' ? 'synced' : 'running'}>{feature.stage === 'done' ? 'done' : `stage: ${feature.stage}`}</StatusBadge>
            ) : (
              <StatusBadge kind="disabled">no Spec Kit file yet</StatusBadge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {feature ? (
              <Progress
                value={taskPercent(feature.tasksDone, feature.tasksTotal)}
                className="min-w-32 flex-1 flex-nowrap items-center gap-2"
                aria-label="Tasks done"
                data-tasks-progress
              >
                <span className="mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  tasks {feature.tasksDone} / {feature.tasksTotal || '—'}
                </span>
              </Progress>
            ) : null}
            <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              Flow agent
              <FormSelect
                size="sm"
                allowEmpty
                emptyLabel="not assigned"
                aria-label="Agent for the whole flow"
                triggerClassName="w-32"
                disabled={pending}
                value={flow.flowAssignment.agent ?? ''}
                onValueChange={(value) =>
                  run(() => assignSpecAgent({ workspaceId: data.workspaceId, featureId: data.featureId, nodeKey: '', agent: value === '' ? null : value }))
                }
                options={flowAgents.map((id) => ({ value: id, label: agentOptionLabel(id, data.untestedAgents) }))}
              />
            </span>
          </div>
          <Stepper groups={groups} nextRequired={flow.nextRequired} done={feature?.stage === 'done'} onPick={pick} />
          <Collapsible>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <CollapsibleTrigger className="group/how flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                <Icon n="info" className="size-3.5" />
                How this works
                <Icon n="chev" className="size-3 transition-transform group-data-panel-open/how:rotate-90" />
              </CollapsibleTrigger>
              <span>
                Next: <span className="mono font-medium text-foreground">{next ? next.label : 'none'}</span>
              </span>
              <span className="flex items-center gap-1.5">
                Seen on this spec:
                {flow.observedFlow.length > 0 ? flow.observedFlow.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
              </span>
            </div>
            <CollapsibleContent>
              <div className="mt-2 space-y-1.5 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                <p>
                  A switch only affects ACC: a step that is off is left out of the progress and out of what ACC tells the agent in the chat. The Spec Kit
                  command still runs if you call it. Nothing is written to <span className="mono">.specify/</span> or <span className="mono">specs/</span>, and
                  assigning an agent does not start it.
                </p>
                {flow.workflow ? (
                  <p>
                    Workflow steps come from <span className="mono">{flow.workflow.id}</span> ({flow.workflow.name}). Extensions come from{' '}
                    <span className="mono">.specify/extensions.yml</span>.
                  </p>
                ) : (
                  <p>
                    Extensions come from <span className="mono">.specify/extensions.yml</span>. The order of the six steps is fixed.
                  </p>
                )}
                {flow.skipClarify ? (
                  <p>Clarify has no Clarifications section in spec.md. ACC leaves the step on; switch it off if this spec does not need it.</p>
                ) : null}
              </div>
            </CollapsibleContent>
          </Collapsible>
          {note ? (
            <p className="text-xs text-destructive" role="alert">
              {note}
            </p>
          ) : null}
        </Card>
        <ol className="space-y-1.5" aria-label="Flow steps">
          {groups.map((group) => (
            <StepRow
              key={group.core.key}
              group={group}
              data={data}
              next={group.core.key === flow.nextRequired}
              open={Boolean(open[group.core.key])}
              onOpenChange={(value) => setOpen((current) => ({ ...current, [group.core.key]: value }))}
              busy={pending}
              run={run}
            />
          ))}
        </ol>
      </section>
      <section className="min-w-0 xl:sticky xl:top-4 xl:self-start" aria-label="Chat with an agent">
        {chat}
      </section>
    </div>
  );
}
