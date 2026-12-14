import { useCallback, useState, type ReactNode } from 'react';
import type { SpecFlowPage } from '@acc/server-client/browser';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { groupFlowRows } from '../lib/spec-flow-layout';
import { taskPercent } from '../lib/speckit';
import { agentOptionLabel, StepRow, Stepper, useFlowAgents } from './SpecFlowRows';
import { useSpecActions } from '../hooks/useSpecActions';

/**
 * Library > Spec Kit > one spec (apps/web `SpecFlowView`): the fixed flow with ACC's switches and agents on the left, the chat
 * (passed in) on the right.
 */
export function SpecFlowView({ data, chat }: { data: SpecFlowPage; chat: ReactNode }) {
  const { t, rich } = useI18n();
  const actions = useSpecActions(data.workspaceId, data.featureId);
  const { flow } = data;
  const flowAgents = useFlowAgents(data.agents, flow.flowAssignment.agent);
  const groups = groupFlowRows(flow.rows);
  const next = flow.nextRequired ? flow.rows.find((row) => row.key === flow.nextRequired) : null;
  // Closed by default, except the next required step.
  const [open, setOpen] = useState<Record<string, boolean>>(() => (flow.nextRequired ? { [flow.nextRequired]: true } : {}));
  const pick = useCallback((key: string) => {
    setOpen((current) => ({ ...current, [key]: true }));
    requestAnimationFrame(() =>
      document
        .getElementById(`step-${key}`)
        ?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    );
  }, []);
  const feature = flow.feature;
  const mono = (text: string) => <span className="mono">{text}</span>;
  return (
    <div data-page="spec-flow" className="mx-auto grid max-w-[1440px] gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
      <section className="min-w-0 space-y-2.5" aria-label={t('d.sf.flow_aria')}>
        <Card size="flat" className="space-y-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold">{feature?.name ?? data.featureId}</h1>
              <p className="mono truncate text-xs text-muted-foreground">
                <R kind="repo">{data.workspaceId}</R> · specs/{data.featureId}
              </p>
            </div>
            {feature ? (
              <StatusBadge kind={feature.stage === 'done' ? 'synced' : 'running'}>
                {feature.stage === 'done' ? t('d.sf.chip_done') : t('d.sf.stage', { stage: feature.stage })}
              </StatusBadge>
            ) : (
              <StatusBadge kind="disabled">{t('d.sf.no_file')}</StatusBadge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            {feature ? (
              <Progress
                value={taskPercent(feature.tasksDone, feature.tasksTotal)}
                className="min-w-32 flex-1 flex-nowrap items-center gap-2"
                aria-label={t('d.sf.tasks_aria')}
                data-tasks-progress
              >
                <span className="mono text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                  {t('d.sf.tasks', { done: feature.tasksDone, total: feature.tasksTotal || '—' })}
                </span>
              </Progress>
            ) : null}
            <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              {t('d.sf.flow_agent')}
              <FormSelect
                size="sm"
                allowEmpty
                emptyLabel={t('d.sf.not_assigned')}
                aria-label={t('d.sf.flow_agent_aria')}
                triggerClassName="w-32"
                disabled={actions.busy}
                value={flow.flowAssignment.agent ?? ''}
                onValueChange={(value) => actions.assign('', value === '' ? null : value)}
                options={flowAgents.map((id) => ({ value: id, label: agentOptionLabel(id, data.untestedAgents, t) }))}
              />
            </span>
          </div>
          <Stepper groups={groups} nextRequired={flow.nextRequired} done={feature?.stage === 'done'} onPick={pick} />
          <Collapsible>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <CollapsibleTrigger className="group/how flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                <Icon n="info" className="size-3.5" />
                {t('d.sf.how')}
                <Icon n="chev" className="size-3 transition-transform group-data-panel-open/how:rotate-90" />
              </CollapsibleTrigger>
              <span>
                {t('d.sf.next')} <span className="mono font-medium text-foreground">{next ? next.label : t('d.sf.none')}</span>
              </span>
              <span className="flex items-center gap-1.5">
                {t('d.sf.seen_on_spec')}
                {flow.observedFlow.length > 0 ? flow.observedFlow.map((tool) => <Tag key={tool}>{tool}</Tag>) : <span>—</span>}
              </span>
            </div>
            <CollapsibleContent>
              <div className="mt-2 space-y-1.5 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                <p>{rich('d.sf.how_switch', { specify: mono('.specify/'), specs: mono('specs/') })}</p>
                {flow.workflow ? (
                  <p>{rich('d.sf.how_workflow', { id: mono(flow.workflow.id), name: flow.workflow.name, file: mono('.specify/extensions.yml') })}</p>
                ) : (
                  <p>{rich('d.sf.how_extensions', { file: mono('.specify/extensions.yml') })}</p>
                )}
                {flow.skipClarify ? <p>{t('d.sf.skip_clarify')}</p> : null}
              </div>
            </CollapsibleContent>
          </Collapsible>
          {actions.note ? (
            <p className="text-xs text-destructive" role="alert">
              {actions.note}
            </p>
          ) : null}
        </Card>
        <ol className="space-y-1.5" aria-label={t('d.sf.steps_aria')}>
          {groups.map((group) => (
            <StepRow
              key={group.core.key}
              group={group}
              data={data}
              next={group.core.key === flow.nextRequired}
              open={Boolean(open[group.core.key])}
              onOpenChange={(value) => setOpen((current) => ({ ...current, [group.core.key]: value }))}
              actions={actions}
            />
          ))}
        </ol>
      </section>
      <section className="min-w-0 xl:sticky xl:top-4 xl:self-start" aria-label={t('d.sc.title')}>
        {chat}
      </section>
    </div>
  );
}
