import type { ReactNode } from 'react';
import type { MergeCategory, MergeConflictKey } from '@/features/workspaces/lib/actions';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tag } from '@/components/ui/tag';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import type { MergeKey } from '@/features/workspaces/lib/dict';
import { activeConflicts, canStart, type After, type MergeEvent, type MergeState, type Side } from './merge-flow';

export type MergeT = (key: MergeKey, vars?: Record<string, string | number | null | undefined>) => string;

const STEPS = ['target', 'data', 'confirm', 'done'] as const;
const STEP_OF: Record<MergeState['step'], (typeof STEPS)[number]> = { target: 'target', data: 'data', confirm: 'confirm', running: 'confirm', done: 'done' };

const CATEGORY_KEY: Record<MergeCategory, { label: MergeKey; hint: MergeKey }> = {
  memories: { label: 'merge.cat.memories', hint: 'merge.cat.memories.h' },
  profile: { label: 'merge.cat.profile', hint: 'merge.cat.profile.h' },
  handoffs: { label: 'merge.cat.handoffs', hint: 'merge.cat.handoffs.h' },
  sessions: { label: 'merge.cat.sessions', hint: 'merge.cat.sessions.h' },
  drift: { label: 'merge.cat.drift', hint: 'merge.cat.drift.h' },
  history: { label: 'merge.cat.history', hint: 'merge.cat.history.h' },
  switches: { label: 'merge.cat.switches', hint: 'merge.cat.switches.h' },
  speckit: { label: 'merge.cat.speckit', hint: 'merge.cat.speckit.h' },
};

const CONFLICT_KEY: Record<MergeConflictKey, MergeKey> = {
  profile: 'merge.conflict.profile',
  content: 'merge.conflict.content',
  'memory-settings': 'merge.conflict.memory-settings',
  'handoff-settings': 'merge.conflict.handoff-settings',
  tools: 'merge.conflict.tools',
  switches: 'merge.conflict.switches',
  'spec-flow': 'merge.conflict.spec-flow',
};

export interface MergeViewProps {
  /** Title and description. The dialog passes its own `DialogTitle`/`DialogDescription`, which need the dialog context. */
  heading: ReactNode;
  state: MergeState;
  dispatch: (event: MergeEvent) => void;
  t: MergeT;
  onPlan: () => void;
  onGo: () => void;
  onClose: () => void;
}

/** The whole dialog body, one step at a time. No hooks: the state lives in the caller, so it renders the same on the server. */
export function MergeView({ heading, state, dispatch, t, onPlan, onGo, onClose }: MergeViewProps) {
  const current = STEPS.indexOf(STEP_OF[state.step]);
  return (
    <>
      <DialogHeader>{heading}</DialogHeader>
      <ol className="flex flex-wrap items-center gap-2 text-xs" aria-label="Steps" data-testid="merge-steps">
        {STEPS.map((step, index) => (
          <li
            key={step}
            className={`flex items-center gap-1.5 ${index === current ? 'font-medium text-foreground' : 'text-muted-foreground'}`}
            aria-current={index === current ? 'step' : undefined}
          >
            <span
              className={`grid size-5 place-items-center rounded-full border text-[10px] ${index <= current ? 'border-primary bg-primary text-primary-foreground' : ''}`}
            >
              {index + 1}
            </span>
            {t(`merge.step.${step === 'done' ? 'result' : step}` as MergeKey)}
            {index < STEPS.length - 1 ? <span className="mx-1 h-px w-4 bg-border" aria-hidden="true" /> : null}
          </li>
        ))}
      </ol>
      {state.error ? (
        <p role="alert" className="rounded-md border border-error/40 bg-error/5 px-3 py-2 text-xs text-error" data-testid="merge-error">
          {state.step === 'target' || state.step === 'data' ? t('merge.load.fail', { message: state.error }) : t('merge.fail', { message: state.error })}
        </p>
      ) : null}
      {state.step === 'target' ? <TargetStep state={state} dispatch={dispatch} t={t} onPlan={onPlan} onClose={onClose} /> : null}
      {state.step === 'data' ? <DataStep state={state} dispatch={dispatch} t={t} /> : null}
      {state.step === 'confirm' || state.step === 'running' ? <ConfirmStep state={state} dispatch={dispatch} t={t} onGo={onGo} /> : null}
      {state.step === 'done' ? <DoneStep state={state} t={t} onClose={onClose} /> : null}
    </>
  );
}

type StepProps = Pick<MergeViewProps, 'state' | 'dispatch' | 't'>;

function TargetStep({ state, dispatch, t, onPlan, onClose }: StepProps & { onPlan: () => void; onClose: () => void }) {
  const targets = state.targets;
  return (
    <>
      <fieldset className="space-y-2" data-testid="merge-target">
        <legend className="mb-1 text-xs font-medium">{t('merge.target.label')}</legend>
        {targets === null ? (
          <p className="text-xs text-muted-foreground">{t('merge.loading')}</p>
        ) : targets.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('merge.target.none')}</p>
        ) : (
          <RadioGroup
            value={state.target ?? ''}
            onValueChange={(value) => dispatch({ type: 'choose', target: String(value) })}
            className="max-h-72 overflow-y-auto"
          >
            {targets.map((target) => (
              <Label key={target.id} className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-[13px] font-normal hover:bg-accent/40">
                <RadioGroupItem value={target.id} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="mono font-medium">
                      <R>{target.id}</R>
                    </span>
                    {target.suggestion ? <Tag>{t(target.suggestion === 'remote' ? 'merge.target.suggest.remote' : 'merge.target.suggest.name')}</Tag> : null}
                    {target.pathMissing ? <Tag>{t('merge.target.missing')}</Tag> : null}
                    {target.disabled ? <Tag>{t('merge.target.disabled')}</Tag> : null}
                  </span>
                  <span className="mono block truncate text-xs text-muted-foreground">
                    <R>{target.path}</R>
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        )}
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('merge.cancel')}
        </Button>
        <Button type="button" disabled={!state.target || state.loading} onClick={onPlan}>
          {state.loading ? <Icon n="loader" className="animate-spin" /> : null}
          {state.loading ? t('merge.loading') : t('merge.next')}
        </Button>
      </DialogFooter>
    </>
  );
}

function DataStep({ state, dispatch, t }: StepProps) {
  const plan = state.plan;
  if (!plan) return null;
  const conflicts = activeConflicts(state);
  const stays = plan.dropped.filter((item) => item.rows > 0).map((item) => `${item.table} ${item.rows}`);
  return (
    <>
      <p className="mono text-xs text-muted-foreground">
        <R>{t('merge.paths', { from: plan.from, to: plan.to })}</R>
      </p>
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium">{t('merge.data.h')}</h3>
        <div className="flex gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => dispatch({ type: 'all' })}>
            {t('merge.data.all')}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => dispatch({ type: 'none' })}>
            {t('merge.data.none')}
          </Button>
        </div>
      </div>
      <ul className="max-h-64 space-y-1 overflow-y-auto" data-testid="merge-categories">
        {plan.categories.map((category) => {
          const keys = CATEGORY_KEY[category.id];
          const checked = state.picked.includes(category.id);
          return (
            <li key={category.id}>
              <Label className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-[13px] font-normal hover:bg-accent/40">
                <Checkbox
                  className="mt-0.5"
                  checked={checked}
                  onCheckedChange={() => dispatch({ type: 'toggle', category: category.id })}
                  data-category={category.id}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-medium">{t(keys.label)}</span>
                    <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums" data-count={category.count}>
                      {category.count > 0 ? t('merge.data.rows', { n: category.count }) : t('merge.data.empty')}
                    </span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{t(keys.hint)}</span>
                </span>
              </Label>
            </li>
          );
        })}
      </ul>
      {conflicts.length > 0 ? (
        <fieldset className="space-y-2 rounded-md border border-drift/40 bg-drift/5 px-3 py-2" data-testid="merge-conflicts">
          <legend className="px-1 text-xs font-medium">{t('merge.conflict.h')}</legend>
          {conflicts.map((conflict) => (
            <div key={conflict.key} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span>{t(CONFLICT_KEY[conflict.key], { n: conflict.count })}</span>
              <RadioGroup
                value={state.sides[conflict.key] ?? 'target'}
                onValueChange={(value) => dispatch({ type: 'side', key: conflict.key, side: value === 'source' ? 'source' : 'target' })}
                className="flex w-auto gap-3"
                aria-label={t(CONFLICT_KEY[conflict.key], { n: conflict.count })}
              >
                {(['target', 'source'] as Side[]).map((side) => (
                  <Label key={side} className="flex cursor-pointer items-center gap-1.5 text-xs font-normal">
                    <RadioGroupItem value={side} />
                    {t(side === 'target' ? 'merge.conflict.target' : 'merge.conflict.source')}
                  </Label>
                ))}
              </RadioGroup>
            </div>
          ))}
        </fieldset>
      ) : null}
      {stays.length > 0 ? <p className="text-xs text-muted-foreground">{t('merge.stays', { what: stays.join(', ') })}</p> : null}
      <AfterChoice state={state} dispatch={dispatch} t={t} />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => dispatch({ type: 'back' })}>
          {t('merge.back')}
        </Button>
        <Button type="button" onClick={() => dispatch({ type: 'review' })} disabled={state.picked.length === 0 && state.after !== 'remove'}>
          {t('merge.next')}
        </Button>
      </DialogFooter>
    </>
  );
}

function AfterChoice({ state, dispatch, t }: StepProps) {
  const options: { value: After; label: MergeKey }[] = [
    { value: 'disable', label: 'merge.after.disable' },
    { value: 'keep', label: 'merge.after.keep' },
    { value: 'remove', label: 'merge.after.remove' },
  ];
  return (
    <fieldset className="space-y-1.5" data-testid="merge-after">
      <legend className="mb-1 text-xs font-medium">{t('merge.after.h')}</legend>
      <RadioGroup value={state.after} onValueChange={(value) => dispatch({ type: 'after', after: value as After })}>
        {options.map((option) => (
          <Label key={option.value} className="flex cursor-pointer items-start gap-2 text-[13px] font-normal">
            <RadioGroupItem value={option.value} className="mt-0.5" />
            <span>
              <span className={option.value === 'remove' ? 'text-error' : ''}>{t(option.label)}</span>
              {option.value === 'remove' ? <span className="block text-xs text-muted-foreground">{t('merge.after.remove.h')}</span> : null}
            </span>
          </Label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

function ConfirmStep({ state, dispatch, t, onGo }: StepProps & { onGo: () => void }) {
  const plan = state.plan;
  const backupFolder = state.backupFolder ?? '';
  const running = state.step === 'running';
  if (!plan) return null;
  const picked = plan.categories.filter((category) => state.picked.includes(category.id));
  const removing = state.after === 'remove';
  return (
    <>
      <div className="space-y-2" data-testid="merge-confirm">
        <h3 className="text-sm font-medium">{t('merge.confirm.h')}</h3>
        <p className="text-[13px]">{t('merge.confirm.body', { folder: backupFolder })}</p>
        <p className="mono text-xs text-muted-foreground" data-testid="merge-backup-folder">
          {t('merge.confirm.backup')}: {backupFolder}
        </p>
        <p className="mono text-xs text-muted-foreground">
          <R>{t('merge.paths', { from: plan.from, to: plan.to })}</R>
        </p>
        {picked.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('merge.confirm.none')}</p>
        ) : (
          <ul className="space-y-0.5 text-[13px]">
            {picked.map((category) => (
              <li key={category.id} className="flex justify-between gap-3">
                <span>{t(CATEGORY_KEY[category.id].label)}</span>
                <span className="text-muted-foreground tabular-nums">{category.count}</span>
              </li>
            ))}
          </ul>
        )}
        {removing ? (
          <Label className="flex items-start gap-2 rounded-md border border-error/40 bg-error/5 px-3 py-2 text-[13px] font-normal">
            <Checkbox className="mt-0.5" checked={state.understood} onCheckedChange={(next) => dispatch({ type: 'understood', value: next === true })} />
            <span>
              {t('merge.confirm.remove', { r: state.from })}
              <span className="block text-xs text-muted-foreground">{t('merge.after.remove.h')}</span>
            </span>
          </Label>
        ) : null}
        {running ? (
          <div className="space-y-1" role="status" aria-live="polite" data-testid="merge-running">
            <p className="flex items-center gap-2 text-[13px] font-medium">
              <Icon n="loader" className="animate-spin" />
              {t('merge.running')}
            </p>
            <p className="text-xs text-muted-foreground">{t('merge.running.sub')}</p>
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={running} onClick={() => dispatch({ type: 'back' })}>
          {t('merge.back')}
        </Button>
        <Button type="button" variant={removing ? 'destructive' : 'default'} disabled={running || !canStart(state)} onClick={onGo}>
          {removing ? t('merge.go.remove', { r: state.from }) : t('merge.go')}
        </Button>
      </DialogFooter>
    </>
  );
}

function DoneStep({ state, t, onClose }: Pick<StepProps, 'state' | 't'> & { onClose: () => void }) {
  const summary = state.summary;
  if (!summary || !state.plan) return null;
  const { plan } = state;
  const rows = Object.entries(summary.moved);
  return (
    <>
      <div className="space-y-2" data-testid="merge-result">
        <h3 className="flex items-center gap-2 text-sm font-medium">
          <Icon n="check" className="text-synced" />
          {t('merge.ok.title', { from: plan.from, to: plan.to })}
        </h3>
        <ul className="space-y-0.5 text-[13px]">
          {rows.map(([id, n]) => (
            <li key={id} className="flex justify-between gap-3">
              <span>{t(CATEGORY_KEY[id as MergeCategory].label)}</span>
              <span className="text-muted-foreground tabular-nums">{n}</span>
            </li>
          ))}
        </ul>
        {summary.folded > 0 ? <p className="text-xs text-muted-foreground">{t('merge.ok.folded', { n: summary.folded })}</p> : null}
        {summary.rewritten > 0 ? <p className="text-xs text-muted-foreground">{t('merge.ok.paths', { n: summary.rewritten })}</p> : null}
        <p className="mono text-xs break-all text-muted-foreground" data-testid="merge-backup">
          {summary.backup ? t('merge.ok.backup', { file: summary.backup }) : t('merge.ok.nobackup')}
        </p>
        {summary.removed ? (
          <p className="text-xs text-muted-foreground">{t('merge.ok.removed', { r: plan.from, date: summary.purgeAfter?.slice(0, 10) })}</p>
        ) : summary.disabledSource ? (
          <p className="text-xs text-muted-foreground">{t('merge.ok.disabled', { r: plan.from })}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">{t('merge.ok.next', { to: plan.to })}</p>
      </div>
      <DialogFooter>
        <Button type="button" onClick={onClose}>
          {t('merge.close')}
        </Button>
      </DialogFooter>
    </>
  );
}
