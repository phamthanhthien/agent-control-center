import { LiveWorkflow } from '@/features/sessions/components/WorkflowGraph';
import type { SpecFlowPage } from '@acc/server-client/browser';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Tag } from '@/components/ui/tag';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { agentLabel, targetOfAgent } from '@/lib/agents';
import { cn } from '@/lib/utils';
import { countHooks, flowAgentChoices, stepperState, switchOriginParts, type FlowRowData, type StepGroup, type StepperState } from '../lib/spec-flow-layout';
import type { SpecActions } from '../hooks/useSpecActions';

type Row = FlowRowData;
type T = ReturnType<typeof useI18n>['t'];

const WHERE: Record<Row['source'], MessageKey> = { override: 'd.sf.where_override', default: 'd.sf.where_default', implicit: 'd.sf.where_implicit' };

/** `on (this spec)`, `on (default)` or `on (not set)`: where the switch value comes from. */
export function useSwitchOrigin(): (row: Pick<Row, 'enabled' | 'source'>) => string {
  const { t } = useI18n();
  return (row) => {
    const parts = switchOriginParts(row);
    return t('d.sf.origin', { state: parts.state === 'on' ? t('d.sf.on') : t('d.sf.off'), where: t(WHERE[parts.where]) });
  };
}

/** An option label: the agent's name, with "(untested)" when its ACP adapter has not run against the real tool yet. */
export function agentOptionLabel(id: string, untested: readonly string[], t: T): string {
  const name = agentLabel(targetOfAgent(id));
  return untested.includes(id) ? t('d.sf.agent_untested', { agent: name, untested: t('v.acp_untested') }) : name;
}

/** The agents a step or the flow can be given: the ones that are switched on, plus the one already assigned. */
export function useFlowAgents(all: readonly string[], assigned?: string | null): string[] {
  const enabled = useEnabledAgents();
  return flowAgentChoices(all, (id) => enabled.has(targetOfAgent(id)), assigned);
}

function StatusChip({ row }: { row: Row }) {
  const { t } = useI18n();
  if (!row.enabled) return <StatusBadge kind="disabled">{t('d.sf.chip_off')}</StatusBadge>;
  if (row.status === 'done') return <StatusBadge kind="synced">{t('d.sf.chip_done')}</StatusBadge>;
  if (row.status === 'running') return <StatusBadge kind="running">{t('d.sf.chip_running')}</StatusBadge>;
  if (row.status === 'not_started') return <StatusBadge kind="disabled">{t('d.sf.chip_not_started')}</StatusBadge>;
  return null;
}

const STATE_LABEL: Record<StepperState, MessageKey> = {
  done: 'd.sf.st_done',
  running: 'd.sf.st_running',
  next: 'd.sf.st_next',
  off: 'd.sf.st_off',
  todo: 'd.sf.st_todo',
};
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
  actions,
  compact,
}: {
  row: Row;
  actions: SpecActions;
  /** Collapsed step rows keep to one line: the origin text moves to the detail and stays in the tooltip. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const origin = useSwitchOrigin();
  const tip = t(row.enabled ? 'd.sf.tip_use' : 'd.sf.tip_skip');
  return (
    <span className="flex items-center gap-1.5" title={compact ? `${origin(row)}. ${tip}` : tip}>
      <StatusSwitch
        aria-label={t('d.sf.switch_aria', { label: row.label })}
        checked={row.enabled}
        disabled={actions.busy}
        onCheckedChange={(next: boolean) => actions.setSwitch(row.key, next)}
      />
      {compact ? null : (
        <span className="text-[11px] whitespace-nowrap text-muted-foreground" data-switch-origin={row.source}>
          {origin(row)}
        </span>
      )}
    </span>
  );
}

function AgentCell({ row, data, actions, triggerClassName = 'w-32' }: { row: Row; data: SpecFlowPage; actions: SpecActions; triggerClassName?: string }) {
  const { t } = useI18n();
  const agents = useFlowAgents(data.agents, row.assigned.agent);
  const assigned = row.assigned.agent;
  return (
    <FormSelect
      size="sm"
      allowEmpty
      emptyLabel={row.assigned.source === 'flow' && assigned ? t('d.sf.agent_flow', { agent: agentLabel(targetOfAgent(assigned)) }) : t('d.sf.no_agent')}
      aria-label={t('d.sf.agent_aria', { label: row.label })}
      triggerClassName={triggerClassName}
      disabled={actions.busy}
      value={row.assigned.source === 'step' ? (assigned ?? '') : ''}
      onValueChange={(value) => actions.assign(row.key, value === '' ? null : value)}
      options={agents.map((id) => ({ value: id, label: agentOptionLabel(id, data.untestedAgents, t) }))}
    />
  );
}

function SeenTools({ row }: { row: Row }) {
  const { t } = useI18n();
  return (
    <span className="flex items-center gap-1.5">
      {t('d.sf.seen')}
      {row.observed.length > 0 ? row.observed.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
    </span>
  );
}

/** A hook, workflow step or gate, nested in the detail of the core step it hangs on. */
function NestedRow({ row, data, actions }: { row: Row; data: SpecFlowPage; actions: SpecActions }) {
  const { t } = useI18n();
  if (row.kind === 'gate') {
    return (
      <li className="flex items-center gap-2 text-xs text-muted-foreground" data-node-kind="gate">
        <Icon n="shield" className="size-3.5" />
        <span className="font-medium text-foreground">{t('d.sf.gate')}</span>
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
          <Tag>{t('d.sf.wf_step')}</Tag>
        )}
        <StatusChip row={row} />
        <SwitchCell row={row} actions={actions} />
        <AgentCell row={row} data={data} actions={actions} />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {row.command ? <span className="mono truncate">{row.command}</span> : null}
        {row.kind === 'hook' ? (
          <>
            <span title={t('d.sf.sk_tip')}>
              <StatusBadge kind={row.specKitEnabled ? 'synced' : 'disabled'}>{t(row.specKitEnabled ? 'd.sf.sk_enabled' : 'd.sf.sk_disabled')}</StatusBadge>
            </span>
            <Tag>{t(row.optional ? 'd.sf.optional' : 'd.sf.required')}</Tag>
          </>
        ) : null}
        {row.description ? (
          <span className="min-w-0 truncate" title={row.description}>
            {row.description}
          </span>
        ) : null}
        {row.hookNote ? <span>{t('d.sf.hook_note', { note: row.hookNote })}</span> : null}
        <SeenTools row={row} />
        {row.hasOverride ? (
          <Button size="compact" variant="outline" disabled={actions.busy} onClick={() => actions.reset(row.key)}>
            {t('d.sf.use_default')}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** One core step: a single line (name, status, hooks count, switch, agent) and a closed detail with the rest. */
export function StepRow({
  group,
  data,
  next,
  open,
  onOpenChange,
  actions,
}: {
  group: StepGroup;
  data: SpecFlowPage;
  next: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: SpecActions;
}) {
  const { t } = useI18n();
  const origin = useSwitchOrigin();
  const row = group.core;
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
            aria-label={t('d.sf.details', { label: row.label })}
          >
            <Icon n="chev" className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-panel-open/trigger:rotate-90" />
            <span className="mono min-w-0 truncate text-[13px] font-semibold" title={row.label}>
              {row.label}
            </span>
            {next ? <Tag active>{t('d.sf.st_next')}</Tag> : null}
          </CollapsibleTrigger>
          <span className="flex shrink-0 items-center gap-2 [&>*]:shrink-0">
            <StatusChip row={row} />
            {hooks > 0 ? (
              <span className="text-xs whitespace-nowrap text-muted-foreground">{hooks === 1 ? t('d.sf.hooks_one') : t('d.sf.hooks_n', { n: hooks })}</span>
            ) : null}
            <SwitchCell row={row} actions={actions} compact />
            <AgentCell row={row} data={data} actions={actions} triggerClassName="w-24 min-w-0" />
          </span>
        </div>
        <CollapsibleContent keepMounted>
          <div className="space-y-2 border-t px-2.5 py-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {row.command ? <span className="mono">{row.command}</span> : null}
              <span data-switch-origin={row.source}>{t('d.sf.switch_origin', { origin: origin(row) })}</span>
              <SeenTools row={row} />
              {row.hasOverride ? (
                <Button size="compact" variant="outline" disabled={actions.busy} onClick={() => actions.reset(row.key)}>
                  {t('d.sf.use_default')}
                </Button>
              ) : null}
            </div>
            {open && row.sessionIds?.map((id) => <LiveWorkflow key={id} id={id} />)}
            {group.nested.length > 0 ? (
              <ul className="space-y-1.5" aria-label={t('d.sf.hooks_of', { label: row.label })}>
                {group.nested.map((nested) => (
                  <NestedRow key={nested.key} row={nested} data={data} actions={actions} />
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
export function Stepper({
  groups,
  nextRequired,
  done,
  onPick,
}: {
  groups: StepGroup[];
  nextRequired: string | null;
  done: boolean;
  onPick: (key: string) => void;
}) {
  const { t } = useI18n();
  return (
    <ol className="flex items-start gap-0 overflow-x-auto pb-0.5" aria-label={t('d.sf.progress_aria')} data-stepper>
      {groups.map(({ core }) => {
        const state = stepperState(core, nextRequired);
        const label = `${core.label}: ${t(STATE_LABEL[state])}`;
        return (
          <li key={core.key} className="flex min-w-0 flex-1 items-center" data-step={core.key} data-step-state={state}>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onPick(core.key)}
              className="h-auto min-w-0 flex-1 flex-col items-center gap-1 rounded-md px-1 py-0.5 font-normal hover:bg-transparent"
              aria-label={label}
              title={label}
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
        <span className={cn('mono text-[11px]', done ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{t('d.sf.st_done')}</span>
      </li>
    </ol>
  );
}
