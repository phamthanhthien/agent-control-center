import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import type { AcpPage } from '@acc/server-client/browser';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PromptInput, PromptInputFooter, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from '@/components/ui/prompt-input';
import { Switch } from '@/components/ui/switch';
import { useI18n } from '@/hooks/useI18n';
import { useLocalSetting, writeLocalSetting } from '@/hooks/useLocalSetting';
import { cn } from '@/lib/utils';
import { useRefreshModelsMutation } from '@/services/mutations/acp/useRefreshModelsMutation';
import { useStartSessionMutation } from '@/services/mutations/acp/useStartSessionMutation';
import { useAcpRepoQuery } from '@/services/queries/acp/useAcpRepoQuery';
import { useAgentModelsQuery } from '@/services/queries/acp/useAgentModelsQuery';
import { branchSuffix, defaultBranchName } from '../lib/branch-name';
import { mergeModels } from '../lib/model-list';
import { GLOBAL_WORKSPACE, isGlobal, resolveStartTarget, type WorkspaceMode } from '../lib/start-target';
import { AgentIcon } from './AgentBadge';
import { ModelEffortPicker } from './ModelEffortPicker';
import { RepoCombobox } from './RepoCombobox';

interface Remembered {
  workspace?: string;
  agent?: string;
  mode?: WorkspaceMode;
  readOnly?: boolean;
}

/** The last choices of the form, under apps/web's key, so both dashboards start the same way. */
const LAST_KEY = 'acc.console.start';

function parse(raw: string): Remembered {
  try {
    const value = JSON.parse(raw) as Remembered;
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="space-y-1.5">
      <h3 id={id} className="lbl">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A tile for a pick of one out of a few: highlighted when chosen. */
function Tile({
  selected,
  disabled,
  onClick,
  children,
  ...rest
}: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg border px-3 py-2 text-left text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        selected ? 'border-primary bg-primary/5' : 'hover:bg-accent'
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * The new-session form (apps/web `StartPanel`): the repository (or Global, no repository), where the session works (the checkout,
 * a new worktree or an existing one), the agent, and the first message with the Model and Effort pills and read-only. The line
 * above Start says in one sentence what will happen.
 */
export function StartPanel({ data }: { data: AcpPage }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [lastRaw, saveLast] = useLocalSetting(LAST_KEY, '{}');
  const last = useMemo(() => parse(lastRaw), [lastRaw]);
  const startable = data.agents.filter((a) => !a.problem);
  const [picked, setPicked] = useState<Remembered>({});
  const choose = (patch: Partial<Remembered>) => setPicked((old) => ({ ...old, ...patch }));

  // With no repository registered the form starts on Global, which needs none.
  const workspace =
    [picked.workspace, last.workspace].find((id) => id && (isGlobal(id) || data.workspaces.some((w) => w.id === id))) ??
    data.workspaces[0]?.id ??
    GLOBAL_WORKSPACE;
  const global = isGlobal(workspace);
  const agent = [picked.agent, last.agent].find((id) => id && startable.some((a) => a.id === id)) ?? startable[0]?.id ?? data.agents[0]?.id ?? '';
  const chosen = data.agents.find((a) => a.id === agent);
  const readOnly = picked.readOnly ?? last.readOnly ?? false;

  const repo = useAcpRepoQuery(global ? null : workspace);
  const shown = repo.data?.id === workspace ? repo.data : null;
  const busyRepo = !global && (data.liveByWorkspace[workspace] ?? 0) > 0;
  const others = shown?.worktrees.filter((w) => !w.main) ?? [];
  // Another live session in the checkout makes a worktree the default, until the person picks.
  const remembered = last.mode === 'existing' && others.length === 0 ? undefined : last.mode;
  const mode: WorkspaceMode = picked.mode ?? (busyRepo && (remembered ?? 'current') === 'current' ? 'worktree' : (remembered ?? 'current'));
  const [folder, setFolder] = useState('');
  const folderPath = others.some((w) => w.path === folder) ? folder : (others[0]?.path ?? '');
  const [base, setBase] = useState('');
  const baseRef = shown?.branches.includes(base) ? base : (shown?.branch ?? shown?.branches[0] ?? '');
  const [prompt, setPrompt] = useState('');
  const [suffix] = useState(branchSuffix);
  const [branchEdit, setBranchEdit] = useState<string | null>(null);
  const branch = branchEdit ?? defaultBranchName(prompt, suffix);

  // The agent's model list is probed on the server (kept 24 hours); until it answers, and when it fails, past sessions' models.
  const probeAgent = chosen && !chosen.problem ? agent : null;
  const probe = useAgentModelsQuery(probeAgent);
  const refresh = useRefreshModelsMutation();
  const loadingModels = Boolean(probeAgent) && (probe.isFetching || refresh.isPending);
  const models = mergeModels(probe.data?.models ?? [], data.recentModels[agent] ?? []);
  const [model, setModel] = useState('');
  const modelValue = models.includes(model) ? model : '';

  const start = useStartSessionMutation();
  const [error, setError] = useState('');
  const existing = mode === 'existing' ? others.find((w) => w.path === folderPath) : undefined;
  const clash = global ? 0 : mode === 'current' ? (shown?.liveHere ?? 0) : mode === 'existing' ? (existing?.live ?? 0) : 0;
  const agentLabel = chosen?.label ?? agent;
  const target = resolveStartTarget({ workspace, mode, details: shown, folder: folderPath, branch, base: baseRef });
  const summary =
    target.kind === 'global'
      ? t('v.acp_sum_global', { agent: agentLabel })
      : target.kind === 'worktree'
        ? t('v.acp_sum_worktree', { agent: agentLabel, repo: workspace, branch: target.branch || '…', base: target.base || 'HEAD' })
        : target.kind === 'in'
          ? t('v.acp_sum_in', { agent: agentLabel, path: target.path, branch: target.branch ?? t('v.acp_sum_detached') })
          : t('v.acp_sum_in', { agent: agentLabel, path: '…', branch: '—' });
  const ready = Boolean(
    workspace && agent && !chosen?.problem && (global || (!(mode === 'worktree' && !branch.trim()) && !(mode === 'existing' && !folderPath)))
  );

  const submit = () => {
    if (!ready || start.isPending) return;
    setError('');
    saveLast(JSON.stringify({ workspace, agent, mode, readOnly } satisfies Remembered));
    start.mutate(
      {
        agent,
        workspaceId: workspace,
        ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
        ...(global
          ? {}
          : {
              workspaceMode: mode,
              ...(mode === 'worktree' ? { branch: branch.trim(), ...(baseRef ? { base: baseRef } : {}) } : {}),
              ...(mode === 'existing' ? { folder: folderPath } : {}),
            }),
        ...(modelValue ? { model: modelValue } : {}),
        ...(readOnly ? { readOnly: true } : {}),
      },
      {
        onSuccess: (result) => {
          if (!result.ok || !result.sessionId) return setError(result.message);
          // The message box of the new session starts in the same approval mode.
          if (readOnly) writeLocalSetting(`acc.approval.${result.sessionId}`, '1', '0');
          void navigate({ to: '/console', search: { session: result.sessionId } });
        },
        onError: (err) => setError(err instanceof Error ? err.message : t('d.err.title')),
      }
    );
  };

  const frequent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of data.sessions) counts.set(s.workspace, (counts.get(s.workspace) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [data.sessions]);
  const recent = data.sessions.filter((s) => !s.archivedAt).slice(0, 5);

  return (
    <div
      className="flex min-h-0 flex-1 justify-center overflow-y-auto p-6"
      data-acp-start
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="flex w-full max-w-4xl flex-col gap-8 lg:flex-row">
        <form
          className="min-w-0 flex-1 space-y-5"
          aria-labelledby="h-new"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div>
            <h2 id="h-new" className="text-lg font-semibold">
              {t('v.acp_new')}
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">{t('v.acp_intro_short')}</p>
          </div>

          <Section title={t('v.acp_workspace')} id="s-repo">
            <RepoCombobox id="acp-ws" workspaces={data.workspaces} value={workspace} onChange={(id) => choose({ workspace: id })} />
            <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs" data-repo-summary aria-live="polite">
              {global ? (
                <p className="flex items-start gap-2 text-muted-foreground" data-global-summary>
                  <Icon n="globe" className="mt-0.5 size-3.5 shrink-0" />
                  <span>{t('v.acp_global_hint')}</span>
                </p>
              ) : !shown ? (
                <p className="text-muted-foreground">{repo.isPending ? t('v.acp_repo_loading') : t('v.acp_repo_unknown')}</p>
              ) : !shown.isRepo ? (
                <p className="text-muted-foreground">{t('v.acp_repo_not_git')}</p>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-muted-foreground">{t('v.acp_sum_path')}</dt>
                  <dd className="mono min-w-0 truncate" title={shown.path}>
                    {shown.shortPath}
                  </dd>
                  <dt className="text-muted-foreground">{t('v.acp_sum_branch')}</dt>
                  <dd className="mono min-w-0 truncate">{shown.branch ?? t('v.acp_sum_detached')}</dd>
                  <dt className="text-muted-foreground">{t('v.acp_sum_remote')}</dt>
                  <dd>
                    {shown.upstream
                      ? shown.ahead || shown.behind
                        ? `${t('v.acp_wt_ahead', { n: shown.ahead ?? 0 })}, ${t('v.acp_wt_behind', { n: shown.behind ?? 0 })} (${shown.upstream})`
                        : t('v.acp_sum_in_sync', { remote: shown.upstream })
                      : t('v.acp_sum_no_remote')}
                  </dd>
                  <dt className="text-muted-foreground">{t('v.acp_sum_changes')}</dt>
                  <dd>{shown.dirty > 0 ? t('v.acp_wt_dirty', { n: shown.dirty }) : t('v.acp_wt_clean')}</dd>
                </dl>
              )}
            </div>
            {clash > 0 ? (
              <p className="flex items-start gap-2 rounded-lg border border-drift/40 bg-drift/10 px-3 py-2 text-xs" role="alert" data-clash-warning>
                <Icon n="alert" className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('v.acp_clash', { n: clash })}</span>
              </p>
            ) : null}
          </Section>

          {global ? null : (
            <Section title={t('v.acp_ws_mode')} id="s-mode">
              <div role="radiogroup" aria-labelledby="s-mode" className="flex flex-wrap gap-2">
                <Tile selected={mode === 'current'} onClick={() => choose({ mode: 'current' })} data-mode="current">
                  <span className="text-[13px] font-medium">{t('v.acp_ws_current')}</span>
                  <span className="mono truncate text-muted-foreground">
                    {shown?.branch ?? '—'}
                    {shown ? ` · ${shown.dirty > 0 ? t('v.acp_wt_dirty', { n: shown.dirty }) : t('v.acp_wt_clean')}` : ''}
                  </span>
                </Tile>
                <Tile selected={mode === 'worktree'} onClick={() => choose({ mode: 'worktree' })} data-mode="worktree">
                  <span className="text-[13px] font-medium">{t('v.acp_ws_worktree')}</span>
                  <span className="text-muted-foreground">{busyRepo ? t('v.acp_ws_busy') : t('v.acp_ws_worktree_short')}</span>
                </Tile>
                <Tile selected={mode === 'existing'} disabled={others.length === 0} onClick={() => choose({ mode: 'existing' })} data-mode="existing">
                  <span className="text-[13px] font-medium">{t('v.acp_ws_existing')}</span>
                  <span className="text-muted-foreground">
                    {others.length === 0 ? t('v.acp_ws_existing_none') : t('v.acp_ws_existing_n', { n: others.length })}
                  </span>
                </Tile>
              </div>
              {mode === 'worktree' ? (
                <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2" data-mode-fields="worktree">
                  <div className="space-y-1.5">
                    <Label htmlFor="acp-base" className="text-xs font-normal text-muted-foreground">
                      {t('v.acp_wt_base')}
                    </Label>
                    <FormSelect
                      key={`${workspace}:${shown?.branches.length ?? 0}`}
                      id="acp-base"
                      value={baseRef}
                      onValueChange={setBase}
                      options={(shown?.branches ?? []).map((name) => ({ value: name, label: <span className="mono">{name}</span> }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acp-branch" className="text-xs font-normal text-muted-foreground">
                      {t('v.acp_wt_branch')}
                    </Label>
                    <Input
                      id="acp-branch"
                      className="mono"
                      value={branch}
                      onChange={(e) => setBranchEdit(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                </div>
              ) : null}
              {mode === 'existing' && others.length > 0 ? (
                <div className="space-y-1.5 rounded-lg border p-3" data-mode-fields="existing">
                  <Label htmlFor="acp-folder" className="text-xs font-normal text-muted-foreground">
                    {t('v.acp_ws_existing_pick')}
                  </Label>
                  <FormSelect
                    key={`${workspace}:${others.length}`}
                    id="acp-folder"
                    value={folderPath}
                    onValueChange={setFolder}
                    options={others.map((w) => ({
                      value: w.path,
                      label: (
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="mono truncate">{w.branch ?? w.shortPath}</span>
                          <span className="mono truncate text-muted-foreground">{w.shortPath}</span>
                          {w.live > 0 ? <span className="shrink-0 text-muted-foreground">· {t('v.acp_ws_live_n', { n: w.live })}</span> : null}
                        </span>
                      ),
                    }))}
                  />
                </div>
              ) : null}
            </Section>
          )}

          <Section title={t('v.acp_agent')} id="s-agent">
            <div role="radiogroup" aria-labelledby="s-agent" className="flex flex-wrap gap-2">
              {data.agents.map((a) => (
                <Tile key={a.id} selected={a.id === agent} disabled={Boolean(a.problem)} onClick={() => choose({ agent: a.id })} data-agent-card={a.id}>
                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                    <AgentIcon agent={a.id} />
                    {a.label}
                  </span>
                  <span className={a.problem ? 'text-destructive' : 'text-muted-foreground'}>
                    {a.problem ? t('v.acp_as_not_installed') : t('v.acp_as_ready')}
                    {a.untested && !a.problem ? ` · ${t('v.acp_untested')}` : ''}
                  </span>
                </Tile>
              ))}
            </div>
            {data.agents.length === 0 ? <p className="text-xs text-muted-foreground">{t('v.acp_no_agents')}</p> : null}
            {chosen?.problem ? <p className="text-xs whitespace-pre-wrap text-destructive">{chosen.problem}</p> : null}
            {chosen?.untested && !chosen.problem ? <p className="text-xs text-muted-foreground">{t('v.acp_untested_hint')}</p> : null}
          </Section>

          <Section title={t('v.acp_first_prompt')} id="s-prompt">
            <PromptInput data-start-composer>
              <PromptInputTextarea
                id="acp-first"
                rows={3}
                aria-labelledby="s-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="max-h-48 min-h-20"
              />
              <PromptInputFooter>
                <PromptInputTools>
                  <Label
                    htmlFor="acp-start-ro"
                    className="flex h-7 items-center gap-2 rounded-full px-2 text-[12px] font-normal text-muted-foreground"
                    title={t('v.acp_readonly_hint')}
                  >
                    <Switch id="acp-start-ro" checked={readOnly} onCheckedChange={(on) => choose({ readOnly: on === true })} />
                    {t('v.acp_mode_readonly')}
                  </Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="rounded-full"
                    disabled={!probeAgent || loadingModels}
                    aria-label={t('v.acp_models_refresh')}
                    title={t('v.acp_models_refresh')}
                    data-models-refresh
                    onClick={() => probeAgent && refresh.mutate(probeAgent)}
                  >
                    <Icon n="refresh" className={cn(loadingModels && 'animate-spin')} />
                  </Button>
                  {loadingModels ? (
                    <span className="text-[11px] text-muted-foreground" role="status" data-models-loading>
                      {t('v.acp_models_loading')}
                    </span>
                  ) : null}
                </PromptInputTools>
                <PromptInputTools className="ml-auto">
                  <ModelEffortPicker models={models} value={modelValue} onChange={setModel} defaultLabel={t('v.acp_model_default')} disabled={!probeAgent} />
                  <PromptInputSubmit
                    type="submit"
                    disabled={start.isPending || !ready}
                    aria-label={t('v.acp_start')}
                    title={t('v.acp_start')}
                    data-start-send
                  />
                </PromptInputTools>
              </PromptInputFooter>
            </PromptInput>
          </Section>
          {error ? (
            <p className="text-xs whitespace-pre-wrap text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <div className="sticky bottom-0 -mx-1 space-y-2 border-t bg-card/95 px-1 py-3 backdrop-blur">
            <p className="text-[13px]" data-start-summary>
              {summary}
            </p>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={start.isPending || !ready} data-start>
                <Icon n="play" />
                {start.isPending ? t('v.acp_starting') : t('v.acp_start')}
              </Button>
              <span className="text-xs text-muted-foreground">{t('v.acp_start_key')}</span>
            </div>
          </div>
        </form>

        <aside className="w-full shrink-0 space-y-6 lg:w-64" aria-label={t('v.acp_recent')}>
          {frequent.length > 0 ? (
            <section className="space-y-1.5" data-frequent>
              <h3 className="lbl">{t('v.acp_frequent')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {frequent.map(([id, n]) => (
                  <Button
                    key={id}
                    type="button"
                    size="compact"
                    variant={id === workspace ? 'secondary' : 'outline'}
                    disabled={!isGlobal(id) && !data.workspaces.some((w) => w.id === id)}
                    onClick={() => choose({ workspace: id })}
                  >
                    <span className="mono">{isGlobal(id) ? t('v.acp_global') : <R kind="repo">{id}</R>}</span>
                    <span className="text-muted-foreground">{n}</span>
                  </Button>
                ))}
              </div>
            </section>
          ) : null}
          <section className="space-y-1.5" data-recent>
            <h3 className="lbl">{t('v.acp_recent')}</h3>
            {recent.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('v.acp_none')}</p>
            ) : (
              <ul className="space-y-1">
                {recent.map((s) => (
                  <li key={s.id}>
                    <Link
                      to="/console"
                      search={{ session: s.id }}
                      className="block rounded-md border border-transparent px-2 py-1.5 text-xs hover:bg-accent"
                      title={s.title ?? s.id}
                    >
                      <span className="block truncate text-[13px] font-medium">{s.title ? <R>{s.title}</R> : s.id}</span>
                      <span className="mono flex items-center gap-1 text-muted-foreground">
                        <span className="truncate">{isGlobal(s.workspace) ? t('v.acp_global') : <R kind="repo">{s.repo}</R>}</span>
                        <span aria-hidden>·</span>
                        <span className="truncate">{s.branch ?? '—'}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
