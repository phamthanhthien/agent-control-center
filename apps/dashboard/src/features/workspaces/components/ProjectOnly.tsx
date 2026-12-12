import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import type { KeepOption, ProjectOnlyPreview } from '@/features/workspaces/lib/actions';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tag } from '@/components/ui/tag';
import { CopyButton } from '@/components/common/CopyButton';
import { fillConfirm } from '@/components/common/Confirm';
import { Icon } from '@/components/common/Icon';
import { agentLabel } from '@/lib/agents';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { applyProjectOnlyAction, previewProjectOnlyAction } from '@/features/workspaces/lib/actions';
import { PROJECT_ONLY_DICT, type ProjectOnlyKey } from '@/features/workspaces/lib/project-only-dict';

/** What the client needs of the stored mode; mirrors `ProjectOnlySetting` without importing @acc/core into the bundle. */
export interface ProjectOnlyState {
  on: boolean;
  keep: { kind: 'rule' | 'skill' | 'prompt' | 'memory'; id: string }[];
}

type Keep = ProjectOnlyState['keep'][number];

export function usePo() {
  const lang = useLocale();
  return (key: ProjectOnlyKey, vars: Record<string, string | number | undefined> = {}) =>
    fillConfirm(
      pick(PROJECT_ONLY_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === undefined ? undefined : String(value)]))
    );
}

const keyOf = (item: Keep): string => `${item.kind}:${item.id}`;
const nf = (value: number): string => value.toLocaleString('en-US');

/** The `acc workspace set` command that does the same, shown in the dialog so the UI never hides what runs. */
function cliOf(workspaceId: string, on: boolean, keep: Keep[]): string {
  const keepArg = keep.length > 0 ? ` --keep ${keep.map(keyOf).join(',')}` : '';
  return `acc workspace set ${workspaceId} --project-only ${on ? 'on' : 'off'}${keepArg} --yes`;
}

/** Badge shown on a workspace row and in the header while the mode is on. */
export function ProjectOnlyBadge() {
  const t = usePo();
  return (
    <Tag title={t('po.badge.tip')} data-testid="project-only-badge">
      {t('po.badge')}
    </Tag>
  );
}

type Mode = 'on' | 'off' | 'edit';

/**
 * The workspace header control: the switch, and (while the mode is on) the button that edits the kept global items. Both open the
 * same dialog, which previews the sync first; nothing is stored or written until the owner confirms there.
 */
export function ProjectOnlyControl({ workspaceId, state, options }: { workspaceId: string; state: ProjectOnlyState; options: KeepOption[] }) {
  const t = usePo();
  const [mode, setMode] = useState<Mode | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]" data-testid="project-only-control">
      <label className="inline-flex items-center gap-2 font-medium">
        <Switch
          size="default"
          checked={state.on}
          aria-label={t('po.switch')}
          onCheckedChange={(next) => setMode(next ? 'on' : 'off')}
          data-testid="project-only-switch"
        />
        {t('po.switch')}
      </label>
      {state.on ? <ProjectOnlyBadge /> : null}
      <span className="text-xs text-muted-foreground">{t('po.hint')}</span>
      {state.on ? (
        <Button type="button" variant="secondary" size="sm" onClick={() => setMode('edit')} data-testid="project-only-keep">
          {state.keep.length > 0 ? t('po.keep.n', { n: state.keep.length }) : t('po.keep')}
        </Button>
      ) : null}
      <ProjectOnlyDialog workspaceId={workspaceId} state={state} options={options} mode={mode} onClose={() => setMode(null)} />
    </div>
  );
}

function ProjectOnlyDialog({
  workspaceId,
  state,
  options,
  mode,
  onClose,
}: {
  workspaceId: string;
  state: ProjectOnlyState;
  options: KeepOption[];
  mode: Mode | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={mode !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-xl" data-testid="project-only-dialog">
        {/* Keyed by the mode, so each opening starts from the stored setting with no preview and no error. */}
        {mode ? <DialogBody key={mode} workspaceId={workspaceId} state={state} options={options} mode={mode} onClose={onClose} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function DialogBody({
  workspaceId,
  state,
  options,
  mode,
  onClose,
}: {
  workspaceId: string;
  state: ProjectOnlyState;
  options: KeepOption[];
  mode: Mode;
  onClose: () => void;
}) {
  const t = usePo();
  const router = useRouter();
  const on = mode !== 'off';
  const [keep, setKeep] = useState<Keep[]>(state.keep);
  const [filter, setFilter] = useState('');
  const [preview, setPreview] = useState<ProjectOnlyPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const latest = useRef(0);

  // The plan follows the picker: each change asks again, and only the newest answer is shown.
  useEffect(() => {
    const ticket = latest.current + 1;
    latest.current = ticket;
    const timer = setTimeout(() => {
      setPreview(null);
      setError(null);
      void previewProjectOnlyAction(workspaceId, { on, keep }).then((res) => {
        if (latest.current !== ticket) return;
        if (res.ok) setPreview(res.preview);
        else setError(res.message);
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [workspaceId, on, keep]);

  const grouped = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const kinds: Keep['kind'][] = ['rule', 'skill', 'prompt', 'memory'];
    return kinds
      .map((kind) => ({ kind, items: options.filter((item) => item.kind === kind && (!needle || `${item.id} ${item.title}`.toLowerCase().includes(needle))) }))
      .filter((group) => group.items.length > 0);
  }, [options, filter]);

  const toggle = (item: KeepOption, checked: boolean) =>
    setKeep((current) =>
      checked
        ? [...current.filter((entry) => keyOf(entry) !== keyOf(item)), { kind: item.kind, id: item.id }]
        : current.filter((entry) => keyOf(entry) !== keyOf(item))
    );

  const apply = async () => {
    setApplying(true);
    const res = await applyProjectOnlyAction(workspaceId, { on, keep });
    setApplying(false);
    if (res.ok) {
      onClose();
      router.refresh();
    } else setError(res.message);
  };

  const titleKey = mode === 'on' ? 'po.dlg.on' : mode === 'off' ? 'po.dlg.off' : 'po.dlg.edit';
  const confirmKey = mode === 'on' ? 'po.dlg.confirm.on' : mode === 'off' ? 'po.dlg.confirm.off' : 'po.dlg.confirm.edit';
  const byAgent = new Map<string, ProjectOnlyPreview['files']>();
  for (const file of preview?.files ?? []) byAgent.set(file.targetId, [...(byAgent.get(file.targetId) ?? []), file]);

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(titleKey, { id: workspaceId })}</DialogTitle>
        <DialogDescription>{t('po.dlg.sub')}</DialogDescription>
      </DialogHeader>

      {on ? (
        <div className="space-y-2" data-testid="project-only-picker">
          <div>
            <p className="lbl">{t('po.keep')}</p>
            <p className="text-xs text-muted-foreground">{t('po.keep.hint')}</p>
          </div>
          {options.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t('po.keep.none')}</p>
          ) : (
            <>
              <Input
                type="search"
                aria-label={t('po.keep.search')}
                placeholder={t('po.keep.search')}
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
              />
              <div className="max-h-48 space-y-2 overflow-auto rounded-md border p-2">
                {grouped.map((group) => (
                  <div key={group.kind}>
                    <p className="lbl mb-1">{t(`po.kind.${group.kind}` as ProjectOnlyKey)}</p>
                    <ul className="space-y-1">
                      {group.items.map((item) => {
                        const checked = keep.some((entry) => keyOf(entry) === keyOf(item));
                        return (
                          <li key={keyOf(item)}>
                            <label className="flex cursor-pointer items-start gap-2 text-[13px]">
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(next) => toggle(item, next === true)}
                                aria-label={`${item.kind} ${item.id}`}
                                className="mt-0.5"
                              />
                              <span className="min-w-0">
                                <span className="mono">{item.id}</span>
                                <span className="block truncate text-xs text-muted-foreground">{item.title}</span>
                              </span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-error">
          {t('po.dlg.error', { message: error })}
        </p>
      ) : null}
      {!preview && !error ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
          <Icon n="loader" className="animate-spin" />
          {t('po.dlg.loading')}
        </p>
      ) : null}
      {preview ? (
        <div className="space-y-3 text-[13px]" data-testid="project-only-preview">
          <div>
            <p className="lbl">{t('po.dlg.tokens')}</p>
            <ul className="mt-1 space-y-0.5">
              {preview.agents.map((agent) => (
                <li key={agent.agentId} className="flex items-baseline justify-between gap-3">
                  <span>{agentLabel(agent.agentId)}</span>
                  <span className="mono tabular-nums">
                    {nf(agent.before)} → {nf(agent.after)}
                    <span className="text-muted-foreground">
                      {' '}
                      ({agent.after - agent.before >= 0 ? '+' : '−'}
                      {nf(Math.abs(agent.after - agent.before))})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="lbl">{t('po.dlg.files')}</p>
            {preview.files.length === 0 ? (
              <p className="mt-1 text-xs text-muted-foreground">{t('po.dlg.nofiles')}</p>
            ) : (
              <div className="mt-1 max-h-44 space-y-2 overflow-auto">
                {[...byAgent].map(([agent, files]) => (
                  <div key={agent}>
                    <p className="text-xs font-medium">{agent === 'acc' ? t('po.dlg.agent.acc') : agentLabel(agent)}</p>
                    <ul className="mono space-y-0.5 text-xs">
                      {files.map((file) => (
                        <li key={`${agent}:${file.path}`}>
                          <span className="text-muted-foreground">{t(`po.dlg.change.${file.change}` as ProjectOnlyKey)}</span> {file.path}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t('po.dlg.note')}</p>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t('po.dlg.cli')}</span>
            <code className="mono truncate rounded bg-muted px-1.5 py-0.5">{cliOf(workspaceId, on, keep)}</code>
            <CopyButton text={cliOf(workspaceId, on, keep)} />
          </div>
        </div>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={applying}>
          {t('po.dlg.cancel')}
        </Button>
        <Button type="button" variant="default" disabled={!preview || applying} onClick={() => void apply()} data-testid="project-only-confirm">
          {applying ? <Icon n="loader" className="animate-spin" /> : null}
          {applying ? t('po.dlg.applying') : t(confirmKey)}
        </Button>
      </DialogFooter>
    </>
  );
}
