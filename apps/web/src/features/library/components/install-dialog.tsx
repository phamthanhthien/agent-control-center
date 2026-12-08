'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { InstallPreview, PreviewItem } from '@acc/cli';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { Input } from '@acc/ui/components/input';
import { RadioGroup, RadioGroupItem } from '@acc/ui/components/radio-group';
import { Tag } from '@acc/ui/components/tag';
import { CopyButton } from '@/components/common/copy-button';
import { Icon } from '@/components/common/icon';
import { agentLabel } from '@/lib/agents';
import { installAction } from '@/features/library/server/install-actions';
import { useQi } from './use-qi';

type Resolution = 'rename' | 'replace' | 'skip';
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nf = (value: number): string => value.toLocaleString('en-US');

interface ItemState {
  selected: boolean;
  resolution: Resolution;
  name: string;
}

function initial(item: PreviewItem): ItemState {
  return { selected: true, resolution: 'rename', name: item.clash?.suggestion ?? item.id };
}

function shell(value: string): string {
  return /^[A-Za-z0-9_./:@=,-]+$/.test(value) ? value : `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * The preview before anything is written: what was found, what each item weighs and which agents can carry it, a safety
 * panel, how to settle a name clash, where it applies and how it loads. The button installs only what is ticked.
 */
export function InstallDialog({
  preview,
  input,
  onClose,
  onInstalled,
}: {
  preview: InstallPreview;
  /** The pasted text, so the dialog can show the `acc install` command that does the same. */
  input: string | null;
  onClose: () => void;
  onInstalled: () => void;
}) {
  const t = useQi();
  const router = useRouter();
  const [items, setItems] = useState<Record<string, ItemState>>(() => Object.fromEntries(preview.items.map((item) => [item.key, initial(item)])));
  const [scope, setScope] = useState<'global' | 'workspaces'>('global');
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [loadMode, setLoadMode] = useState<'always' | 'on-demand'>('always');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const patch = (key: string, next: Partial<ItemState>) => setItems((current) => ({ ...current, [key]: { ...current[key]!, ...next } }));

  const picked = useMemo(
    () =>
      preview.items.filter((item) => {
        const state = items[item.key];
        return state?.selected && !(item.clash && state.resolution === 'skip');
      }),
    [preview.items, items]
  );
  const finalId = (item: PreviewItem): string => (item.clash && items[item.key]?.resolution === 'rename' ? (items[item.key]?.name ?? item.id) : item.id);
  const badName = picked.some((item) => item.clash && items[item.key]?.resolution === 'rename' && !NAME.test(items[item.key]?.name ?? ''));
  const replacing = picked.filter((item) => item.clash && items[item.key]?.resolution === 'replace');
  const onlyGlobal = picked.some((item) => !item.scopable);
  const effectiveScope = onlyGlobal ? 'global' : scope;
  const noWorkspaces = effectiveScope === 'workspaces' && workspaces.length === 0;
  const tokens = picked.reduce((sum, item) => sum + item.tokens, 0);
  const canInstall = picked.length > 0 && !badName && !noWorkspaces && !busy;

  const request = {
    select: picked.map((item) => item.key),
    scope: effectiveScope === 'global' ? ('global' as const) : workspaces,
    loadMode,
    renames: Object.fromEntries(picked.filter((item) => item.clash && items[item.key]?.resolution === 'rename').map((item) => [item.key, finalId(item)])),
    replace: replacing.map((item) => item.key),
    confirmReplace: replacing.length > 0,
  };

  const cli =
    input === null
      ? null
      : [
          'acc install',
          shell(input),
          ...(request.scope === 'global' ? [] : [`--workspace ${request.scope.join(',')}`]),
          ...(loadMode === 'on-demand' ? ['--on-demand'] : []),
          ...(picked.length < preview.items.length ? [`--select ${request.select.join(',')}`] : []),
          ...Object.entries(request.renames).map(([key, name]) => `--rename ${key}=${name}`),
          ...request.replace.map((key) => `--replace ${key}`),
          '--yes',
        ].join(' ');

  const run = async () => {
    setConfirmReplace(false);
    setBusy(true);
    setError(null);
    const res = await installAction(preview.token, request);
    setBusy(false);
    if (res.ok) {
      setDone(t('qi.done', { names: res.result.installed.map((row) => row.key).join(', ') }));
      onInstalled();
      router.refresh();
    } else setError(res.message);
  };

  const { safety } = preview;
  const noSafety = safety.commands.length + safety.scripts.length + safety.urls.length + safety.envNames.length === 0;

  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent className="max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-2xl" data-testid="install-dialog">
          <DialogHeader>
            <DialogTitle>{t('qi.dlg.title', { source: preview.source.label })}</DialogTitle>
            <DialogDescription>{t('qi.dlg.sub')}</DialogDescription>
          </DialogHeader>

          {done ? (
            <p role="status" className="flex items-center gap-2 text-[13px]" data-testid="install-done">
              <Icon n="check" className="text-success" />
              {done}
            </p>
          ) : (
            <div className="space-y-4 text-[13px]">
              <p className="text-xs text-muted-foreground">
                {t('qi.source')}: <span className="mono">{preview.source.url ?? preview.source.label}</span>
                {' · '}
                {preview.source.commit ? t('qi.commit', { commit: preview.source.commit.slice(0, 7) }) : t('qi.nocommit')}
              </p>

              <div>
                <p className="lbl">{t('qi.items')}</p>
                <ul className="mt-1 space-y-2" data-testid="install-items">
                  {preview.items.map((item) => {
                    const state = items[item.key] ?? initial(item);
                    const rename = item.clash && state.resolution === 'rename';
                    return (
                      <li key={item.key} className="rounded-md border p-2.5" data-testid={`install-item-${item.key}`}>
                        <div className="flex items-start gap-2">
                          <Checkbox
                            checked={state.selected && !(item.clash && state.resolution === 'skip')}
                            onCheckedChange={(next) =>
                              patch(item.key, {
                                selected: next === true,
                                ...(next === true && state.resolution === 'skip' ? { resolution: 'rename' as const } : {}),
                              })
                            }
                            aria-label={item.key}
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Tag>{t(`qi.kind.${item.kind}` as const)}</Tag>
                              <span className="mono font-medium">{finalId(item)}</span>
                              <span className="mono text-xs text-muted-foreground" title={t('qi.tokens.tip')}>
                                {item.kind === 'mcp' ? '' : t('qi.tokens', { n: nf(item.tokens) })}
                                {item.tokensExtra > 0 ? ` · ${t('qi.tokens.extra', { n: nf(item.tokensExtra) })}` : ''}
                              </span>
                            </div>
                            {item.description ? <p className="text-xs text-muted-foreground">{item.description}</p> : null}
                            {item.command ? (
                              <p className="mono truncate text-xs" title={item.command}>
                                {t('qi.runs', { command: item.command })}
                              </p>
                            ) : null}
                            {item.files.length > 0 ? (
                              <p className="mono text-xs text-muted-foreground" title={item.files.map((file) => file.path).join('\n')}>
                                {t('qi.files', { n: item.files.length })}:{' '}
                                {item.files
                                  .slice(0, 4)
                                  .map((file) => file.path)
                                  .join(', ')}
                                {item.files.length > 4 ? ', …' : ''}
                              </p>
                            ) : null}
                            <p className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="text-muted-foreground">{t('qi.agents')}:</span>
                              {item.adapters.length === 0 ? (
                                <span className="text-warning">{t('qi.agents.none')}</span>
                              ) : (
                                item.adapters.map((adapter) => <Tag key={adapter}>{agentLabel(adapter)}</Tag>)
                              )}
                            </p>
                            {item.dropped.length > 0 ? (
                              <p className="text-xs text-muted-foreground">{t('qi.dropped', { keys: item.dropped.join(', ') })}</p>
                            ) : null}
                            {item.warnings.map((warning) => (
                              <p key={warning} className="text-warning text-xs">
                                {warning}
                              </p>
                            ))}
                            {item.clash ? (
                              <div className="bg-warning/10 space-y-1.5 rounded p-2" data-testid={`install-clash-${item.key}`}>
                                <p className="flex items-center gap-1.5 text-xs font-medium">
                                  <Icon n="alert" className="text-warning" />
                                  {t('qi.clash', { kind: t(`qi.kind.${item.kind}` as const), id: item.id, where: t(`qi.where.${item.clash.where}` as const) })}
                                </p>
                                <RadioGroup
                                  value={state.resolution}
                                  onValueChange={(value) => patch(item.key, { resolution: value as Resolution, selected: value !== 'skip' })}
                                  className="gap-1"
                                >
                                  <label className="flex items-center gap-2 text-xs">
                                    <RadioGroupItem value="rename" />
                                    {t('qi.clash.rename')}
                                  </label>
                                  {item.clash.where === 'library' && item.clash.installed ? (
                                    <label className="flex items-center gap-2 text-xs">
                                      <RadioGroupItem value="replace" />
                                      {t('qi.clash.replace')}
                                    </label>
                                  ) : null}
                                  <label className="flex items-center gap-2 text-xs">
                                    <RadioGroupItem value="skip" />
                                    {t('qi.clash.skip')}
                                  </label>
                                </RadioGroup>
                                {rename ? (
                                  <div>
                                    <Input
                                      value={state.name}
                                      onChange={(event) => patch(item.key, { name: event.target.value })}
                                      aria-label={t('qi.clash.newname')}
                                      aria-invalid={!NAME.test(state.name)}
                                      className="mono h-8 w-full min-w-0"
                                    />
                                    {!NAME.test(state.name) ? <p className="mt-1 text-xs text-error">{t('qi.clash.bad')}</p> : null}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div data-testid="install-safety">
                <p className="lbl">{t('qi.safety')}</p>
                {noSafety ? <p className="mt-1 text-xs text-muted-foreground">{t('qi.safety.none')}</p> : null}
                <SafetyList title={t('qi.safety.commands')} rows={safety.commands.map((command) => `${command.server}: ${command.line}`)} />
                <SafetyList title={t('qi.safety.env')} rows={safety.envNames} />
                <SafetyList title={t('qi.safety.scripts')} rows={safety.scripts.map((script) => `${script.item} → ${script.path}`)} />
                <SafetyList title={t('qi.safety.urls')} rows={safety.urls} />
                {preview.notes.map((note) => (
                  <p key={note} className="mt-1 text-xs text-muted-foreground">
                    {note}
                  </p>
                ))}
              </div>

              <div className="space-y-2">
                <p className="lbl">{t('qi.target')}</p>
                <RadioGroup value={effectiveScope} onValueChange={(value) => setScope(value as 'global' | 'workspaces')} className="gap-1">
                  <label className="flex items-center gap-2">
                    <RadioGroupItem value="global" />
                    {t('qi.target.global')}
                  </label>
                  <label className={`flex items-center gap-2 ${onlyGlobal || preview.workspaces.length === 0 ? 'opacity-50' : ''}`}>
                    <RadioGroupItem value="workspaces" disabled={onlyGlobal || preview.workspaces.length === 0} />
                    {t('qi.target.ws')}
                  </label>
                </RadioGroup>
                {onlyGlobal ? <p className="text-xs text-muted-foreground">{t('qi.target.globalonly')}</p> : null}
                {preview.workspaces.length === 0 && !onlyGlobal ? <p className="text-xs text-muted-foreground">{t('qi.target.none')}</p> : null}
                {effectiveScope === 'workspaces' ? (
                  <ul className="max-h-32 space-y-1 overflow-auto rounded-md border p-2" data-testid="install-workspaces">
                    {preview.workspaces.map((workspace) => (
                      <li key={workspace.id}>
                        <label className="flex items-center gap-2 text-xs">
                          <Checkbox
                            checked={workspaces.includes(workspace.id)}
                            onCheckedChange={(next) =>
                              setWorkspaces((current) => (next === true ? [...current, workspace.id] : current.filter((id) => id !== workspace.id)))
                            }
                            aria-label={workspace.id}
                          />
                          <span className="mono">{workspace.id}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div className="space-y-2">
                <p className="lbl">{t('qi.load')}</p>
                <RadioGroup value={loadMode} onValueChange={(value) => setLoadMode(value as 'always' | 'on-demand')} className="gap-1">
                  <label className="flex items-center gap-2">
                    <RadioGroupItem value="always" />
                    {t('qi.load.always')}
                  </label>
                  <label className="flex items-center gap-2">
                    <RadioGroupItem value="on-demand" />
                    {t('qi.load.demand')}
                  </label>
                </RadioGroup>
              </div>

              {cli ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t('qi.cli')}</span>
                  <code className="mono truncate rounded bg-muted px-1.5 py-0.5">{cli}</code>
                  <CopyButton text={cli} />
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-xs text-error" data-testid="install-error">
                  {error}
                </p>
              ) : null}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              {done ? 'OK' : t('qi.cancel')}
            </Button>
            {done ? null : (
              <Button
                type="button"
                disabled={!canInstall}
                onClick={() => (replacing.length > 0 ? setConfirmReplace(true) : void run())}
                data-testid="install-confirm"
              >
                {busy ? <Icon n="loader" className="animate-spin" /> : null}
                {busy ? t('qi.installing') : `${t('qi.install', { n: picked.length })} · ${t('qi.tokens', { n: nf(tokens) })}`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmReplace} onOpenChange={setConfirmReplace}>
        <AlertDialogContent data-testid="install-replace-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{t('qi.replace.title', { names: replacing.map((item) => item.key).join(', ') })}</AlertDialogTitle>
            <AlertDialogDescription>{t('qi.replace.body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setConfirmReplace(false)}>
              {t('qi.cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void run()} data-testid="install-replace-ok">
              {t('qi.replace.ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function SafetyList({ title, rows }: { title: string; rows: string[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="mt-2">
      <p className="text-xs font-medium">{title}</p>
      <ul className="mono mt-0.5 max-h-24 space-y-0.5 overflow-auto rounded bg-muted px-2 py-1 text-xs">
        {rows.map((row) => (
          <li key={row} className="break-all">
            {row}
          </li>
        ))}
      </ul>
    </div>
  );
}
