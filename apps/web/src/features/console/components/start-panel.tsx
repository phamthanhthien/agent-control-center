'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition, type ReactNode } from 'react';
import { AlertTriangleIcon, GlobeIcon, RefreshCwIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { Switch } from '@acc/ui/components/switch';
import { Textarea } from '@acc/ui/components/textarea';
import { cn } from '@acc/ui/lib/utils';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { Clock } from '@/components/common/sessions-common';
import { askNotificationPermissionOnce } from '@/components/layout/agent-approvals';
import { branchSuffix, defaultBranchName } from '@/features/console/lib/branch-name';
import { formatModelLabel } from '@/features/console/lib/model-label';
import { mergeModels } from '@/features/console/lib/model-list';
import { GLOBAL_WORKSPACE, isGlobal, resolveStartTarget } from '@/features/console/lib/start-target';
import { loadAgentModels, loadRepoDetails, startAgentSession } from '@/features/console/server/actions';
import type { AgentsPageData } from '@/features/console/server/agents';
import type { RepoDetails } from '@/features/console/server/repos';
import { useLocalSetting } from '@/lib/local-setting';
import { useV } from '@/lib/i18n/use-i18n';
import { AgentIcon } from './agent-select';
import { RepoCombobox } from './repo-combobox';

type Mode = 'current' | 'worktree' | 'existing';

interface Remembered {
  workspace?: string;
  agent?: string;
  mode?: Mode;
  readOnly?: boolean;
}

const LAST_KEY = 'acc.console.start';

// The random part of a new branch name is made in the browser only: the server render has none, so hydration matches.
let clientSuffix = '';
const noop = () => () => {};
function useBranchSuffix(): string {
  return useSyncExternalStore(
    noop,
    () => (clientSuffix ||= branchSuffix()),
    () => ''
  );
}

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
}: { selected: boolean; disabled?: boolean; onClick: () => void; children: ReactNode } & Record<`data-${string}`, string | undefined>) {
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

/** A model as the picker shows it: a readable name and small tags for its settings, with the exact id on hover. */
function ModelOptionLabel({ id }: { id: string }) {
  const label = formatModelLabel(id);
  return (
    <span className="flex min-w-0 items-center gap-1.5" title={id} data-model-option={id}>
      <span className="truncate">{label.name}</span>
      {label.tags.map((tag) => (
        <span key={tag} className="shrink-0 rounded bg-muted px-1 py-px text-[10px] leading-4 text-muted-foreground">
          {tag}
        </span>
      ))}
    </span>
  );
}

/**
 * The new-session form. The repository is a searchable list with its branch and changes. A card under it says what the session
 * will touch (folder, branch, how far it is from the remote, and whether another live session runs in the same folder). The
 * workspace is the current checkout, a new worktree or an existing one. Global, the first repository row, runs the agent with no
 * repository: the workspace choice is hidden. The line above Start says in one sentence what will happen.
 */
export function StartPanel({ data }: { data: AgentsPageData }) {
  const v = useV();
  const router = useRouter();
  const [lastRaw, saveLast] = useLocalSetting(LAST_KEY, '{}');
  const last = useMemo(() => parse(lastRaw), [lastRaw]);
  const startable = data.agents.filter((a) => !a.problem);
  const frequent = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of data.sessions) counts.set(s.repo, (counts.get(s.repo) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4);
  }, [data.sessions]);

  const [picked, setPicked] = useState<{ workspace?: string; agent?: string; mode?: Mode; readOnly?: boolean }>({});
  // With no repository registered the form starts on Global, which needs none.
  const workspace =
    [picked.workspace, last.workspace].find((id) => id && (isGlobal(id) || data.workspaces.some((w) => w.id === id))) ??
    data.workspaces[0]?.id ??
    GLOBAL_WORKSPACE;
  const global = isGlobal(workspace);
  const agent = [picked.agent, last.agent].find((id) => id && startable.some((a) => a.id === id)) ?? startable[0]?.id ?? data.agents[0]?.id ?? '';
  const readOnly = picked.readOnly ?? last.readOnly ?? false;
  const chosen = data.agents.find((a) => a.id === agent);

  const [details, setDetails] = useState<RepoDetails | null>(null);
  useEffect(() => {
    if (!workspace || isGlobal(workspace)) return;
    let stale = false;
    void loadRepoDetails(workspace).then((result) => {
      if (!stale) setDetails(result.details);
    });
    return () => {
      stale = true;
    };
  }, [workspace]);
  const shown = details?.id === workspace ? details : null;
  // Read once per repository; until the answer arrives the card says so.
  const loading = Boolean(workspace) && !global && !shown;

  const busyRepo = !global && (data.liveByWorkspace[workspace] ?? 0) > 0;
  const others = shown?.worktrees.filter((w) => !w.main) ?? [];
  // Another live session in the checkout makes a worktree the default, until the person picks.
  // A remembered choice applies, except that a busy checkout never defaults to itself.
  const remembered = last.mode === 'existing' && others.length === 0 ? undefined : last.mode;
  const mode: Mode = picked.mode ?? (busyRepo && (remembered ?? 'current') === 'current' ? 'worktree' : (remembered ?? 'current'));
  const [folder, setFolder] = useState('');
  const folderPath = others.some((w) => w.path === folder) ? folder : (others[0]?.path ?? '');
  const [base, setBase] = useState('');
  const baseRef = shown?.branches.includes(base) ? base : (shown?.branch ?? shown?.branches[0] ?? '');
  const [prompt, setPrompt] = useState('');
  const suffix = useBranchSuffix();
  const [branchEdit, setBranchEdit] = useState<string | null>(null);
  const branch = branchEdit ?? defaultBranchName(prompt, suffix);
  // The agent's own model list is probed in the background (the server caches it for 24 hours); until it arrives, and when the
  // probe fails, the form offers the models of past sessions.
  const [probe, setProbe] = useState<{ key: string; agent: string; models: string[] } | null>(null);
  const [refresh, setRefresh] = useState({ agent: '', n: 0 });
  const forced = refresh.agent === agent && refresh.n > 0;
  const probeKey = `${agent}:${forced ? refresh.n : 0}`;
  const probeAgent = chosen && !chosen.problem ? agent : '';
  useEffect(() => {
    if (!probeAgent) return;
    let stale = false;
    loadAgentModels(probeAgent, forced)
      .then((answer) => {
        if (!stale) setProbe({ key: probeKey, agent: probeAgent, models: answer.models });
      })
      .catch(() => {
        if (!stale) setProbe({ key: probeKey, agent: probeAgent, models: [] });
      });
    return () => {
      stale = true;
    };
  }, [probeAgent, probeKey, forced]);
  const loadingModels = Boolean(probeAgent) && probe?.key !== probeKey;
  const models = mergeModels(probe?.agent === agent ? probe.models : [], data.recentModels[agent] ?? []);
  const [model, setModel] = useState('');
  const modelValue = models.includes(model) ? model : '';
  const [error, setError] = useState('');
  const [pending, begin] = useTransition();

  // The folder the session will work in, for the summary and the same-folder warning. `current` is the registered folder itself,
  // which can be a linked worktree on its own branch, never the main checkout of the repository.
  const existing = mode === 'existing' ? others.find((w) => w.path === folderPath) : undefined;
  const clash = global ? 0 : mode === 'current' ? (shown?.liveHere ?? 0) : mode === 'existing' ? (existing?.live ?? 0) : 0;
  const agentLabel = chosen?.label ?? agent;
  const target = resolveStartTarget({ workspace, mode, details: shown, folder: folderPath, branch, base: baseRef });
  const summary =
    target.kind === 'global'
      ? v('acp_sum_global', { agent: agentLabel })
      : target.kind === 'worktree'
        ? v('acp_sum_worktree', { agent: agentLabel, repo: workspace, branch: target.branch || '…', base: target.base || 'HEAD' })
        : target.kind === 'in'
          ? v('acp_sum_in', { agent: agentLabel, path: target.path, branch: target.branch ?? v('acp_sum_detached') })
          : v('acp_sum_in', { agent: agentLabel, path: '…', branch: '—' });
  const ready = Boolean(
    workspace && agent && !chosen?.problem && (global || (!(mode === 'worktree' && !branch.trim()) && !(mode === 'existing' && !folderPath)))
  );

  const choose = (patch: Partial<Remembered>) => setPicked((old) => ({ ...old, ...patch }));
  const start = () => {
    if (!ready || pending) return;
    setError('');
    askNotificationPermissionOnce();
    saveLast(JSON.stringify({ workspace, agent, mode, readOnly } satisfies Remembered));
    begin(async () => {
      const result = await startAgentSession({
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
      });
      if (result.ok && result.sessionId) {
        // The message box of the new session starts in the same approval mode.
        if (readOnly) localStorage.setItem(`acc.approval.${result.sessionId}`, '1');
        router.push(`/console?session=${encodeURIComponent(result.sessionId)}`);
      } else setError(result.message);
    });
  };

  const recent = data.sessions.filter((s) => !s.archivedAt).slice(0, 5);
  return (
    <div
      className="flex min-h-0 flex-1 justify-center overflow-y-auto p-6"
      data-acp-start
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          start();
        }
      }}
    >
      <div className="flex w-full max-w-4xl flex-col gap-8 lg:flex-row">
        <form
          className="min-w-0 flex-1 space-y-5"
          aria-labelledby="h-new"
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div>
            <h2 id="h-new" className="text-lg font-semibold">
              {v('acp_new')}
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">{v('acp_intro_short')}</p>
          </div>

          <Section title={v('acp_workspace')} id="s-repo">
            <RepoCombobox id="acp-ws" workspaces={data.workspaces} value={workspace} onChange={(id) => choose({ workspace: id })} />
            <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs" data-repo-summary aria-live="polite">
              {global ? (
                <p className="flex items-start gap-2 text-muted-foreground" data-global-summary>
                  <GlobeIcon className="mt-0.5 size-3.5 shrink-0" />
                  <span>{v('acp_global_hint')}</span>
                </p>
              ) : !shown ? (
                <p className="text-muted-foreground">{loading ? v('acp_repo_loading') : v('acp_repo_unknown')}</p>
              ) : !shown.isRepo ? (
                <p className="text-muted-foreground">{v('acp_repo_not_git')}</p>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-muted-foreground">{v('acp_sum_path')}</dt>
                  <dd className="mono min-w-0 truncate" title={shown.path}>
                    {shown.path}
                  </dd>
                  <dt className="text-muted-foreground">{v('acp_sum_branch')}</dt>
                  <dd className="mono min-w-0 truncate">{shown.branch ?? v('acp_sum_detached')}</dd>
                  <dt className="text-muted-foreground">{v('acp_sum_remote')}</dt>
                  <dd>
                    {shown.upstream
                      ? shown.ahead || shown.behind
                        ? `${v('acp_wt_ahead', { n: shown.ahead ?? 0 })}, ${v('acp_wt_behind', { n: shown.behind ?? 0 })} (${shown.upstream})`
                        : v('acp_sum_in_sync', { remote: shown.upstream })
                      : v('acp_sum_no_remote')}
                  </dd>
                  <dt className="text-muted-foreground">{v('acp_sum_changes')}</dt>
                  <dd>{shown.dirty > 0 ? v('acp_wt_dirty', { n: shown.dirty }) : v('acp_wt_clean')}</dd>
                </dl>
              )}
            </div>
            {clash > 0 ? (
              <p className="flex items-start gap-2 rounded-lg border border-drift/40 bg-drift/10 px-3 py-2 text-xs" role="alert" data-clash-warning>
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>{v('acp_clash', { n: clash })}</span>
              </p>
            ) : null}
          </Section>

          {global ? null : (
            <Section title={v('acp_ws_mode')} id="s-mode">
              <div role="radiogroup" aria-labelledby="s-mode" className="flex flex-wrap gap-2">
                <Tile selected={mode === 'current'} onClick={() => choose({ mode: 'current' })} data-mode="current">
                  <span className="text-[13px] font-medium">{v('acp_ws_current')}</span>
                  <span className="mono truncate text-muted-foreground">
                    {shown?.branch ?? '—'}
                    {shown ? ` · ${shown.dirty > 0 ? v('acp_wt_dirty', { n: shown.dirty }) : v('acp_wt_clean')}` : ''}
                  </span>
                </Tile>
                <Tile selected={mode === 'worktree'} onClick={() => choose({ mode: 'worktree' })} data-mode="worktree">
                  <span className="text-[13px] font-medium">{v('acp_ws_worktree')}</span>
                  <span className="text-muted-foreground">{busyRepo ? v('acp_ws_busy') : v('acp_ws_worktree_short')}</span>
                </Tile>
                <Tile selected={mode === 'existing'} disabled={others.length === 0} onClick={() => choose({ mode: 'existing' })} data-mode="existing">
                  <span className="text-[13px] font-medium">{v('acp_ws_existing')}</span>
                  <span className="text-muted-foreground">
                    {others.length === 0 ? v('acp_ws_existing_none') : v('acp_ws_existing_n', { n: others.length })}
                  </span>
                </Tile>
              </div>
              {mode === 'worktree' ? (
                <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2" data-mode-fields="worktree">
                  <div className="space-y-1.5">
                    <Label htmlFor="acp-base" className="text-xs font-normal text-muted-foreground">
                      {v('acp_wt_base')}
                    </Label>
                    <FormSelect
                      // The branches arrive after the first render; a new key lets the select resolve the label of its value.
                      key={`${workspace}:${shown?.branches.length ?? 0}`}
                      id="acp-base"
                      value={baseRef}
                      onValueChange={setBase}
                      triggerClassName="w-full"
                      disabled={!shown || shown.branches.length === 0}
                      options={(shown?.branches ?? []).map((name) => ({ value: name, label: <span className="mono">{name}</span> }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acp-branch" className="text-xs font-normal text-muted-foreground">
                      {v('acp_wt_branch')}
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
                    {v('acp_ws_existing_pick')}
                  </Label>
                  <FormSelect
                    key={`${workspace}:${others.length}`}
                    id="acp-folder"
                    value={folderPath}
                    onValueChange={setFolder}
                    triggerClassName="w-full"
                    options={others.map((w) => ({
                      value: w.path,
                      label: (
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="mono truncate">{w.branch ?? w.shortPath}</span>
                          <span className="mono truncate text-muted-foreground">{w.shortPath}</span>
                          {w.live > 0 ? <span className="shrink-0 text-muted-foreground">· {v('acp_ws_live_n', { n: w.live })}</span> : null}
                        </span>
                      ),
                    }))}
                  />
                </div>
              ) : null}
            </Section>
          )}

          <Section title={v('acp_agent')} id="s-agent">
            <div role="radiogroup" aria-labelledby="s-agent" className="flex flex-wrap gap-2">
              {data.agents.map((a) => (
                <Tile key={a.id} selected={a.id === agent} disabled={Boolean(a.problem)} onClick={() => choose({ agent: a.id })} data-agent-card={a.id}>
                  <span className="flex items-center gap-1.5 text-[13px] font-medium">
                    <AgentIcon agent={a.id} />
                    {a.label}
                  </span>
                  <span className={a.problem ? 'text-destructive' : 'text-muted-foreground'}>
                    {a.problem ? v('acp_as_not_installed') : v('acp_as_ready')}
                    {a.untested && !a.problem ? ` · ${v('acp_untested')}` : ''}
                  </span>
                </Tile>
              ))}
            </div>
            {data.agents.length === 0 ? <p className="text-xs text-muted-foreground">{v('acp_no_agents')}</p> : null}
            {chosen?.problem ? <p className="text-xs whitespace-pre-wrap text-destructive">{chosen.problem}</p> : null}
            {chosen?.untested && !chosen.problem ? <p className="text-xs text-muted-foreground">{v('acp_untested_hint')}</p> : null}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="acp-start-model" className="text-xs font-normal text-muted-foreground">
                  {v('acp_model_pick')}
                </Label>
                <FormSelect
                  id="acp-start-model"
                  value={modelValue}
                  onValueChange={setModel}
                  size="sm"
                  allowEmpty
                  emptyLabel={v('acp_model_default')}
                  triggerClassName="w-60 max-w-full"
                  // The list is as wide as its longest name, not as the trigger, so no name is cut.
                  className="w-auto max-w-[min(36rem,calc(100vw-2rem))] min-w-(--anchor-width)"
                  options={models.map((m) => ({ value: m, label: <ModelOptionLabel id={m} /> }))}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={!probeAgent || loadingModels}
                  aria-label={v('acp_models_refresh')}
                  title={v('acp_models_refresh')}
                  data-models-refresh
                  onClick={() => setRefresh((old) => ({ agent, n: old.agent === agent ? old.n + 1 : 1 }))}
                >
                  <RefreshCwIcon className={cn(loadingModels && 'animate-spin')} />
                </Button>
                {loadingModels ? (
                  <span className="text-xs text-muted-foreground" role="status" data-models-loading>
                    {v('acp_models_loading')}
                  </span>
                ) : null}
              </div>
              <Label htmlFor="acp-start-ro" className="flex items-center gap-2 text-xs font-normal text-muted-foreground" title={v('acp_readonly_hint')}>
                <Switch id="acp-start-ro" checked={readOnly} onCheckedChange={(on) => choose({ readOnly: on === true })} />
                {v('acp_mode_readonly')}
              </Label>
            </div>
          </Section>

          <Section title={v('acp_first_prompt')} id="s-prompt">
            <Textarea
              id="acp-first"
              rows={4}
              aria-labelledby="s-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="max-h-48 overflow-y-auto p-2.5 text-[13px]"
            />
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
              <Button type="submit" disabled={pending || !ready} data-start>
                <Icon n="play" />
                {pending ? v('acp_starting') : v('acp_start')}
              </Button>
              <span className="text-xs text-muted-foreground">{v('acp_start_key')}</span>
            </div>
          </div>
        </form>

        <aside className="w-full shrink-0 space-y-6 lg:w-64" aria-label={v('acp_recent')}>
          {frequent.length > 0 ? (
            <section className="space-y-1.5" data-frequent>
              <h3 className="lbl">{v('acp_frequent')}</h3>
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
                    <span className="mono">
                      <R kind="repo">{id}</R>
                    </span>
                    <span className="text-muted-foreground">{n}</span>
                  </Button>
                ))}
              </div>
            </section>
          ) : null}
          <section className="space-y-1.5" data-recent>
            <h3 className="lbl">{v('acp_recent')}</h3>
            {recent.length === 0 ? (
              <p className="text-xs text-muted-foreground">{v('acp_none')}</p>
            ) : (
              <ul className="space-y-1">
                {recent.map((s) => (
                  <li key={s.id}>
                    <Link
                      href={`/console?session=${encodeURIComponent(s.id)}`}
                      className="block rounded-md border border-transparent px-2 py-1.5 text-xs hover:bg-accent"
                      title={s.title ?? s.id}
                    >
                      <span className="block truncate text-[13px] font-medium">{s.title ?? s.id}</span>
                      <span className="mono flex items-center gap-1 text-muted-foreground">
                        <span className="truncate">
                          <R kind="repo">{s.repo}</R>
                        </span>
                        <span aria-hidden>·</span>
                        <span className="truncate">{s.worktree?.branch ?? s.branch ?? '—'}</span>
                        <span className="ml-auto shrink-0 font-sans">
                          <Clock iso={s.lastEventAt} />
                        </span>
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
