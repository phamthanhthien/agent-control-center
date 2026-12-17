import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  hooksFileEntryCount,
  loadHooks,
  materialize,
  removeAccHooks,
  updateExcludeBlock,
  EXCLUDE_BEGIN,
  EXCLUDE_END,
  type HookPolicy,
  type HooksFormat,
  type OutputFile,
} from '@acc/core';
import { builtShimSource, hookCommand, installShim, shimPath } from '@acc/hooks-runtime';
import { claudeHooks, renderClaudeHooks } from '@acc/adapters-claude-code';
import { codexHooks, renderCodexHooks } from '@acc/adapters-codex';
import { cursorHooks, renderCursorHooks } from '@acc/adapters-cursor';
import { kiroCliHooks, kiroHooks, renderKiroHooks } from '@acc/adapters-kiro';
import { openDatabase, listHookHealth, workspaces as workspacesTable } from '@acc/db';
import { accHome, destinationFor, resolveAccRoot, isTracked, kiroCliAgent, writeAtomic, writeCliPointer } from '../commands/engine.js';
import { guardRenderOptions } from './guard.js';
import { hookNode, probeActive, probeFlagPath, setProbe, setTelemetry } from './telemetry.js';
import { ingestNow } from '../sessions/sessions.js';
import { hermesHooksInstalled, readHermesHooksStatus, HERMES_HOOKS_NOTES, type HermesHooksStatus } from './hermesHooks.js';

export const DEFAULT_HOOK_TARGETS = ['cursor', 'kiro'] as const;
export const ALL_HOOK_TARGETS = ['cursor', 'kiro', 'claude-code', 'codex'] as const;
export type HookTarget = (typeof ALL_HOOK_TARGETS)[number];

const CAPABILITIES = { cursor: cursorHooks, kiro: kiroHooks, 'claude-code': claudeHooks, codex: codexHooks } as const;

export interface WorkspaceRef {
  id: string;
  path: string;
  delivery: 'local' | 'commit';
}

export interface InstallOptions {
  workspaces: WorkspaceRef[];
  targets?: string[];
  /** Force one scope for every tool. Default is workspace, with user scope only for tools whose file git tracks. */
  scope?: 'workspace' | 'user';
  dryRun?: boolean;
  /** Override for tests; defaults to the real home directory. */
  home?: string;
  node?: string;
  /** kiro-cli agent for the hooks. Defaults to the one saved in machine.yaml; none means kiro-cli hooks are skipped. */
  kiroAgent?: string;
}

export interface PlanItem {
  target: string;
  scope: 'workspace' | 'user';
  /** Why the scope is not the default, for the output. */
  reason?: string;
  workspaces: string[];
  /** Absolute path of the file that is written. */
  dest: string;
  relPath: string;
  format: HooksFormat;
  existing: string | null;
  after: string;
  action: 'create' | 'update' | 'unchanged';
  file: OutputFile;
  repo: string;
  delivery: 'local' | 'commit';
}

interface StateEntry {
  target: string;
  format: HooksFormat;
  scope: 'workspace' | 'user';
  existed: boolean;
  /** Bytes of the file before ACC first touched it, so uninstall can give them back. */
  original: string | null;
  workspaces: string[];
  node: string;
  repo?: string;
  relPath: string;
}

interface State {
  version: 1;
  files: Record<string, StateEntry>;
}

function stateFile(): string {
  return path.join(accHome(), 'hooks-state.json');
}

function readState(): State {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), 'utf8')) as State;
    if (parsed.version === 1 && parsed.files) return parsed;
  } catch {
    // No state yet.
  }
  return { version: 1, files: {} };
}

function writeState(state: State): void {
  writeAtomic(stateFile(), `${JSON.stringify(state, null, 2)}\n`);
}

export async function listWorkspaces(): Promise<WorkspaceRef[]> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    const rows = await db.select().from(workspacesTable);
    return rows.map((row) => ({ id: row.id, path: row.path, delivery: row.delivery === 'commit' ? 'commit' : 'local' }));
  } finally {
    db.$sqlite.close();
  }
}

/** Resolve CLI arguments to registered workspaces: ids or paths, `--all`, or the current directory. */
export async function selectWorkspaces(args: string[], all: boolean, cwd: string): Promise<WorkspaceRef[]> {
  const known = await listWorkspaces();
  if (all) return known;
  if (args.length === 0) {
    const here = path.resolve(cwd);
    const match = known.filter((item) => here === item.path || here.startsWith(`${item.path}${path.sep}`)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!match) throw new Error('This folder is not a registered workspace. Run `acc sync` in the repo first, or pass a workspace id, or use --all.');
    return [match];
  }
  return args.map((arg) => {
    const byId = known.find((item) => item.id === arg);
    const byPath = known.find((item) => item.path === path.resolve(arg));
    const found = byId ?? byPath;
    if (!found) throw new Error(`Unknown workspace: ${arg}`);
    return found;
  });
}

function normalizeTargets(targets: string[] | undefined): HookTarget[] {
  const list = targets && targets.length > 0 ? targets : [...DEFAULT_HOOK_TARGETS];
  for (const target of list)
    if (!(ALL_HOOK_TARGETS as readonly string[]).includes(target)) throw new Error(`Unknown target: ${target}. Use ${ALL_HOOK_TARGETS.join(', ')}.`);
  return list as HookTarget[];
}

function accRoot(): string {
  return resolveAccRoot(process.cwd());
}

/** The re-sync hook from the registry, pointed at the right script for this tool. Only for workspace scope. */
function resyncPolicies(target: string): HookPolicy[] {
  return loadHooks(accRoot()).map((hook) => (hook.event === 'sessionStart' ? { ...hook, command: hookCommand(target) } : hook));
}

function render(target: HookTarget, workspace: WorkspaceRef, scope: 'workspace' | 'user', node: string, shim: string, cliAgent?: string): OutputFile[] {
  const telemetry = { node, shim };
  // A user-level re-sync hook would run `acc sync` in whatever folder the agent opens, so it only goes into the workspace file.
  const hooks = scope === 'workspace' ? resyncPolicies(target) : [];
  switch (target) {
    case 'cursor':
      return renderCursorHooks(hooks, { telemetry, scope });
    case 'kiro':
      return renderKiroHooks(hooks, { telemetry, guard: guardRenderOptions(), scope, cliAgent });
    case 'claude-code':
      return renderClaudeHooks(hooks, workspace.delivery, { telemetry, guard: guardRenderOptions(), scope });
    case 'codex':
      return renderCodexHooks(hooks, { telemetry, guard: guardRenderOptions(), scope });
  }
}

function readIfExists(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Work out what `acc hooks install` would write, without touching the disk. */
export function planInstall(options: InstallOptions): PlanItem[] {
  const home = options.home ?? homedir();
  const node = hookNode(options.node);
  const shim = shimPath(accHome());
  const cliAgent = options.kiroAgent ?? kiroCliAgent();
  const items = new Map<string, PlanItem>();
  for (const workspace of options.workspaces) {
    for (const target of normalizeTargets(options.targets)) {
      let scope: 'workspace' | 'user' = options.scope ?? 'workspace';
      let reason: string | undefined;
      let files = render(target, workspace, scope, node, shim, cliAgent);
      if (scope === 'workspace') {
        const tracked = files.find((file) => isTracked(workspace.path, file.path));
        if (tracked) {
          scope = 'user';
          reason = `${tracked.path} is tracked by git, so ACC leaves it alone and installs for ${target} at user level`;
          files = render(target, workspace, 'user', node, shim, cliAgent);
        }
      }
      for (const file of files) {
        const dest = destinationFor(file, workspace.path, home);
        const found = items.get(dest);
        if (found) {
          found.workspaces.push(workspace.id);
          continue;
        }
        const existing = readIfExists(dest);
        const after = materialize(existing ?? '', file);
        items.set(dest, {
          target,
          scope: file.scope === 'user' ? 'user' : scope,
          reason,
          workspaces: [workspace.id],
          dest,
          relPath: file.path,
          format: file.hooksFormat!,
          existing,
          after,
          action: existing === null ? 'create' : existing === after ? 'unchanged' : 'update',
          file,
          repo: workspace.path,
          delivery: workspace.delivery,
        });
      }
    }
  }
  // A repo-level install next to an ACC user-level file of the same tool runs every hook twice.
  for (const item of items.values()) {
    if (item.scope !== 'workspace') continue;
    const capability = CAPABILITIES[item.target as HookTarget] as (typeof CAPABILITIES)[HookTarget] | undefined;
    if (!capability?.paths.user || item.relPath !== capability.paths.workspace) continue;
    const userFile = path.join(home, ...capability.paths.user.split('/'));
    const text = readIfExists(userFile);
    if (text !== null && hooksFileEntryCount(text, capability.format, ['telemetry']) > 0) {
      const note = duplicateNote([item.dest, userFile]);
      item.reason = item.reason ? `${item.reason}; ${note}` : note;
    }
  }
  return [...items.values()];
}
/**
 * The same ACC hook in a user-level and a repo-level file fires twice per event. The hook records it once, so this is
 * safe; the user-level file is what covers repos without their own hook file (Kiro IDE, Cursor IDE and cursor-agent
 * 2026.12.01 all read it).
 */
export function duplicateNote(files: string[]): string {
  return `ACC hooks are installed twice (${files.join(' and ')}), so every event runs two hooks. ACC records it once, so nothing is lost or counted twice. Keep the user-level file if you want repos without their own hook file recorded too`;
}

function addToExclude(repo: string, relPath: string): void {
  const gitDir = path.join(repo, '.git');
  if (!existsSync(gitDir)) return;
  const excludePath = path.join(gitDir, 'info', 'exclude');
  const current = readIfExists(excludePath) ?? '';
  const block = new RegExp(`${EXCLUDE_BEGIN}\\n([\\s\\S]*?)${EXCLUDE_END}`).exec(current);
  const lines = block?.[1]?.split('\n').filter(Boolean) ?? [];
  mkdirSync(path.dirname(excludePath), { recursive: true });
  writeAtomic(excludePath, updateExcludeBlock(current, [...lines, relPath]));
}

export interface InstallResult {
  shim: string | null;
  items: PlanItem[];
  dryRun: boolean;
}

export function installHooks(options: InstallOptions): InstallResult {
  const items = planInstall(options);
  if (options.dryRun) return { shim: null, items, dryRun: true };
  const shim = installShim(accHome());
  writeCliPointer();
  const state = readState();
  const node = hookNode(options.node);
  for (const item of items) {
    const known = state.files[item.dest];
    state.files[item.dest] = {
      target: item.target,
      format: item.format,
      scope: item.scope,
      existed: known ? known.existed : item.existing !== null,
      original: known ? known.original : item.existing,
      workspaces: [...new Set([...(known?.workspaces ?? []), ...item.workspaces])],
      node,
      repo: item.scope === 'workspace' ? item.repo : undefined,
      relPath: item.relPath,
    };
    if (item.action !== 'unchanged') writeAtomic(item.dest, item.after);
    if (item.scope === 'workspace' && item.delivery === 'local') addToExclude(item.repo, item.relPath);
  }
  writeState(state);
  setTelemetry(true);
  return { shim, items, dryRun: false };
}

function sameJson(a: string, b: string): boolean {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

export interface UninstallAction {
  dest: string;
  target: string;
  result: 'restored' | 'removed-entries' | 'deleted' | 'kept' | 'missing';
}

/**
 * Remove ACC entries. A file ACC created is deleted when nothing else is in it; a file that existed gets its original
 * bytes back when only ACC's entries were added since.
 */
export function uninstallHooks(options: { workspaces: WorkspaceRef[]; all?: boolean; targets?: string[] }): UninstallAction[] {
  const state = readState();
  const wanted = options.targets && options.targets.length > 0 ? new Set(options.targets) : null;
  const ids = new Set(options.workspaces.map((item) => item.id));
  const actions: UninstallAction[] = [];
  for (const [dest, entry] of Object.entries(state.files)) {
    if (wanted && !wanted.has(entry.target)) continue;
    const mine = entry.workspaces.filter((id) => options.all || ids.has(id));
    if (mine.length === 0) continue;
    entry.workspaces = entry.workspaces.filter((id) => !mine.includes(id));
    if (entry.workspaces.length > 0) {
      actions.push({ dest, target: entry.target, result: 'kept' });
      continue;
    }
    const current = readIfExists(dest);
    if (current === null) {
      actions.push({ dest, target: entry.target, result: 'missing' });
    } else {
      const stripped = removeAccHooks(current, entry.format);
      if (stripped === null) {
        if (entry.existed && entry.original !== null) {
          writeAtomic(dest, entry.original);
          actions.push({ dest, target: entry.target, result: 'restored' });
        } else {
          rmSync(dest, { force: true });
          actions.push({ dest, target: entry.target, result: 'deleted' });
        }
      } else if (entry.existed && entry.original !== null && sameJson(stripped, entry.original)) {
        writeAtomic(dest, entry.original);
        actions.push({ dest, target: entry.target, result: 'restored' });
      } else {
        writeAtomic(dest, stripped);
        actions.push({ dest, target: entry.target, result: 'removed-entries' });
      }
    }
    delete state.files[dest];
  }
  writeState(state);
  if (Object.keys(state.files).length === 0 && !hermesHooksInstalled()) setTelemetry(false);
  return actions;
}

export interface HookStatusRow {
  workspace: string;
  target: string;
  /** Kiro only: the IDE and kiro-cli read different files, so they are reported apart. */
  surface?: 'ide' | 'cli';
  installed: boolean;
  scope: 'workspace' | 'user' | null;
  path: string | null;
  entries: number;
  expected: number;
  lastSeenAt: string | null;
  events: number;
  p95Ms: number | null;
  problems: string[];
  actions: string[];
}

/** Last event per workspace and Kiro surface. `hook_health` has no surface column, sessions do. */
function kiroLastSeen(dbFile: string): Map<string, string> {
  const seen = new Map<string, string>();
  if (!existsSync(dbFile)) return seen;
  const db = openDatabase(dbFile);
  try {
    const rows = db.$sqlite
      .prepare(
        "SELECT workspace_id AS ws, surface, MAX(last_event_at) AS last FROM agent_sessions WHERE target_id = 'kiro' AND workspace_id IS NOT NULL GROUP BY workspace_id, surface"
      )
      .all() as unknown as { ws: string; surface: string; last: string | null }[];
    for (const row of rows) if (row.last) seen.set(`${row.ws}|${row.surface}`, row.last);
  } finally {
    db.$sqlite.close();
  }
  return seen;
}

/** Hermes hooks are user level (one `config.yaml` for every repo), so they are reported on their own, not per workspace. */
export interface HermesStatusRow extends HermesHooksStatus {
  lastSeenAt: string | null;
  events: number;
  p95Ms: number | null;
  problems: string[];
  actions: string[];
  /** ACC has not run these hooks against a real Hermes. */
  untested: true;
}

export async function hooksStatus(options: {
  workspaces: WorkspaceRef[];
  home?: string;
}): Promise<{ telemetry: boolean; shim: 'ok' | 'missing' | 'outdated'; probe: boolean; rows: HookStatusRow[]; hermes: HermesStatusRow | null }> {
  const home = options.home ?? homedir();
  try {
    ingestNow({ autoPrune: false });
  } catch {
    // Status must work before the first ingest, with no spool or database.
  }
  const state = readState();
  const dbFile = path.join(accHome(), 'acc.db');
  const health = existsSync(dbFile)
    ? await (async () => {
        const db = openDatabase(dbFile);
        try {
          return await listHookHealth(db);
        } finally {
          db.$sqlite.close();
        }
      })()
    : [];
  const shim = shimPath(accHome());
  let shimState: 'ok' | 'missing' | 'outdated' = existsSync(shim) ? 'ok' : 'missing';
  if (shimState === 'ok') {
    try {
      // The monorepo build and the published package both keep the built hook next to the hooks-runtime module.
      const built = builtShimSource();
      if (readFileSync(built, 'utf8') !== readFileSync(shim, 'utf8')) shimState = 'outdated';
    } catch {
      // Cannot compare: report what we know.
    }
  }
  const telemetryOn = existsSync(path.join(accHome(), 'telemetry.on'));
  const kiroSeen = kiroLastSeen(dbFile);
  const rows: HookStatusRow[] = [];
  for (const workspace of options.workspaces) {
    const targets = new Set<string>(DEFAULT_HOOK_TARGETS);
    for (const entry of Object.values(state.files)) if (entry.workspaces.includes(workspace.id)) targets.add(entry.target);
    const units: { target: HookTarget; surface?: 'ide' | 'cli' }[] = [];
    for (const target of targets as Set<HookTarget>) {
      if (target === 'kiro') units.push({ target, surface: 'ide' }, { target, surface: 'cli' });
      else units.push({ target });
    }
    for (const { target, surface } of units) {
      const cliAgent = kiroCliAgent();
      const capability = surface === 'cli' ? kiroCliHooks : CAPABILITIES[target];
      const cliPath = cliAgent ? `.kiro/agents/${cliAgent}.json` : undefined;
      const expected = capability.events.filter((event) => event.canonical !== 'resync').length;
      const candidates =
        surface === 'cli'
          ? cliPath
            ? [{ scope: 'user' as const, dest: path.join(home, ...cliPath.split('/')) }]
            : []
          : [
              {
                scope: 'workspace' as const,
                dest: path.join(
                  workspace.path,
                  ...(target === 'claude-code'
                    ? workspace.delivery === 'commit'
                      ? '.claude/settings.json'
                      : '.claude/settings.local.json'
                    : capability.paths.workspace
                  ).split('/')
                ),
              },
              { scope: 'user' as const, dest: path.join(home, ...(capability.paths.user ?? capability.paths.workspace).split('/')) },
            ];
      let best: { scope: 'workspace' | 'user'; dest: string; entries: number } | null = null;
      const installedAt: string[] = [];
      for (const candidate of candidates) {
        const text = readIfExists(candidate.dest);
        const entries = text === null ? 0 : hooksFileEntryCount(text, capability.format, ['telemetry']);
        if (entries > 0) installedAt.push(candidate.dest);
        if (entries > 0 && (!best || candidate.scope === 'workspace')) best = { ...candidate, entries };
      }
      const mine = health.filter((row) => row.targetId === target && (row.workspaceId === workspace.id || row.workspaceId === '*'));
      const lastSeen = surface
        ? (kiroSeen.get(`${workspace.id}|${surface}`) ?? null)
        : (mine
            .map((row) => row.lastSeenAt)
            .filter((value): value is string => Boolean(value))
            .sort()
            .at(-1) ?? null);
      const p95s = mine.map((row) => row.p95Ms).filter((value): value is number => typeof value === 'number');
      const problems = [...new Set(mine.map((row) => row.lastProblem).filter((value): value is string => Boolean(value)))];
      const actions: string[] = [];
      if (installedAt.length > 1) actions.push(duplicateNote(installedAt));
      if (surface === 'cli' && !cliAgent)
        actions.push('Pick the agent that gets the hooks: acc hooks install --target kiro --kiro-agent <name> (a new name creates a dedicated agent)');
      else if (!best) actions.push(`Run: acc hooks install ${workspace.id} --target ${target}`);
      else {
        if (best.entries < expected) actions.push(`Only ${best.entries} of ${expected} hooks found: run acc hooks install ${workspace.id} --target ${target}`);
        if (!telemetryOn) actions.push('Telemetry is off: run acc telemetry on');
        if (shimState !== 'ok') actions.push(`Hook script is ${shimState}: run acc hooks install ${workspace.id}`);
        if (target === 'codex') actions.push(`Codex: open /hooks and trust ${expected} ACC hooks`);
        if (target === 'cursor' && !lastSeen) actions.push('Open a chat in Cursor in this repo; Cursor only runs project hooks after you trust the workspace');
        if (target === 'cursor' && best.scope === 'user')
          actions.push(
            `Cursor records this repo through ~/.cursor/hooks.json, but the re-sync hook only goes in the project file: acc hooks install ${workspace.id} --target cursor`
          );
        if (surface === 'ide' && !lastSeen) actions.push('Open a new chat in Kiro IDE in this repo. The IDE runs no hooks until the workspace is trusted');
        if (surface === 'cli' && !lastSeen) actions.push(`Start kiro-cli in this repo with --agent ${cliAgent ?? '<name>'}; only that agent runs the hooks`);
        if (target === 'claude-code' && !lastSeen) actions.push('Start a Claude Code session in this repo');
        const entry = Object.values(state.files).find((item) => item.target === target && item.workspaces.includes(workspace.id));
        if (entry && entry.node !== 'node' && !existsSync(entry.node))
          actions.push(`The node binary in the hooks (${entry.node}) no longer exists: run acc hooks install`);
      }
      rows.push({
        workspace: workspace.id,
        target,
        ...(surface ? { surface } : {}),
        installed: Boolean(best),
        scope: best?.scope ?? null,
        path: best?.dest ?? null,
        entries: best?.entries ?? 0,
        expected,
        lastSeenAt: lastSeen,
        events: mine.reduce((sum, row) => sum + row.count, 0),
        p95Ms: p95s.length > 0 ? Math.max(...p95s) : null,
        problems,
        actions,
      });
    }
  }
  return { telemetry: telemetryOn, shim: shimState, probe: probeActive(), rows, hermes: hermesRow(options.home, health, telemetryOn, shimState) };
}

/** Null when Hermes is not set up here and ACC never installed hooks for it: nothing to report. */
function hermesRow(
  home: string | undefined,
  health: Awaited<ReturnType<typeof listHookHealth>>,
  telemetryOn: boolean,
  shimState: 'ok' | 'missing' | 'outdated'
): HermesStatusRow | null {
  const status = readHermesHooksStatus({ home });
  const mine = health.filter((row) => row.targetId === 'hermes');
  if (!status.installed && !status.hermesPresent && mine.length === 0) return null;
  const seen = mine
    .map((row) => row.lastSeenAt)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const p95s = mine.map((row) => row.p95Ms).filter((value): value is number => typeof value === 'number');
  const problems = [...status.problems, ...new Set(mine.map((row) => row.lastProblem).filter((value): value is string => Boolean(value)))];
  const actions: string[] = [];
  if (!status.installed) actions.push('Off by default. To record Hermes sessions: acc hooks install --target hermes');
  else {
    if (status.entries < status.expected)
      actions.push(`Only ${status.entries} of ${status.expected} hooks found in ${status.configPath}: run acc hooks install --target hermes`);
    if (!telemetryOn) actions.push('Telemetry is off: run acc telemetry on');
    if (shimState !== 'ok') actions.push(`Hook script is ${shimState}: run acc hooks install --target hermes`);
    if (!seen) actions.push(HERMES_HOOKS_NOTES.approval);
  }
  return {
    ...status,
    problems,
    lastSeenAt: seen ?? null,
    events: mine.reduce((sum, row) => sum + row.count, 0),
    p95Ms: p95s.length > 0 ? Math.max(...p95s) : null,
    actions,
    untested: true,
  };
}

export function formatStatus(status: Awaited<ReturnType<typeof hooksStatus>>): string {
  const lines = [`telemetry ${status.telemetry ? 'on' : 'off'} · hook script ${status.shim} · probe ${status.probe ? 'on' : 'off'}`];
  for (const row of status.rows) {
    const state = !row.installed ? 'not installed' : row.lastSeenAt ? 'Hooks working' : 'installed, no events yet';
    const where = row.installed ? ` (${row.scope}, ${row.entries}/${row.expected} hooks)` : '';
    const seen = row.lastSeenAt ? ` · last event ${row.lastSeenAt}${row.p95Ms === null ? '' : ` · p95 ${row.p95Ms} ms`}` : '';
    const name = row.surface ? `kiro ${row.surface === 'ide' ? 'IDE' : 'CLI'}` : row.target;
    lines.push(`${row.workspace} ${name}: ${state}${where}${seen}`);
    for (const problem of row.problems) lines.push(`  ! ${problem}`);
    for (const action of row.actions) lines.push(`  -> ${action}`);
  }
  const hermes = status.hermes;
  if (hermes) {
    const state = !hermes.installed ? 'not installed (opt-in)' : hermes.lastSeenAt ? 'Hooks working' : 'installed, no events yet';
    const where = hermes.installed ? ` (user, ${hermes.entries}/${hermes.expected} hooks)` : '';
    const seen = hermes.lastSeenAt ? ` · last event ${hermes.lastSeenAt}${hermes.p95Ms === null ? '' : ` · p95 ${hermes.p95Ms} ms`}` : '';
    lines.push(`hermes: ${state}${where}${seen} · untested with real Hermes`);
    for (const problem of hermes.problems) lines.push(`  ! ${problem}`);
    for (const action of hermes.actions) lines.push(`  -> ${action}`);
  }
  return lines.join('\n');
}

/** Turn probe mode on or off. Turning it off prints the payload key names collected, never values. */
export async function probeCommand(mode: 'on' | 'off' | 'status'): Promise<string> {
  if (mode === 'on') {
    setProbe(true);
    return 'probe on for 24 hours: hooks now also record the key names of each payload (never values). Run `acc hooks probe off` to see them.';
  }
  if (mode === 'status') return existsSync(probeFlagPath()) ? `probe ${probeActive() ? 'on' : 'expired'}` : 'probe off';
  setProbe(false);
  ingestNow({ autoPrune: false });
  const dbFile = path.join(accHome(), 'acc.db');
  if (!existsSync(dbFile)) return 'probe off';
  const db = openDatabase(dbFile);
  try {
    const rows = db.$sqlite
      .prepare(
        "SELECT s.target_id AS target, e.native AS native, e.meta_json AS meta FROM agent_events e JOIN agent_sessions s ON s.id = e.session_id WHERE json_extract(e.meta_json, '$.probeKeys') IS NOT NULL"
      )
      .all() as {
      target: string;
      native: string;
      meta: string;
    }[];
    const keys = new Map<string, Set<string>>();
    for (const row of rows) {
      const set = keys.get(`${row.target} ${row.native}`) ?? new Set<string>();
      for (const key of (JSON.parse(row.meta) as { probeKeys: string[] }).probeKeys) set.add(key);
      keys.set(`${row.target} ${row.native}`, set);
    }
    if (keys.size === 0) return 'probe off. No probe data was collected yet.';
    return ['probe off. Payload keys seen:', ...[...keys.entries()].sort().map(([name, set]) => `  ${name}: ${[...set].sort().join(', ')}`)].join('\n');
  } finally {
    db.$sqlite.close();
  }
}

export function describePlan(result: InstallResult): string {
  const lines: string[] = [];
  if (result.dryRun) lines.push('dry-run: nothing written');
  else if (result.shim) lines.push(`hook script ${result.shim}`);
  for (const item of result.items) {
    lines.push(`${item.action} ${item.target} ${item.scope} ${item.dest} (${item.workspaces.join(', ')})`);
    if (item.reason) lines.push(`  note: ${item.reason}`);
  }
  if (result.items.length === 0) lines.push('nothing to install');
  // The loop guard is the one ACC hook that can block a tool call: say so, per target, and how to remove it.
  if (guardRenderOptions().loop) {
    const targets = new Set(
      result.items.filter((item) => item.file.content.includes('PreToolUse') || item.file.content.includes('preToolUse')).map((item) => item.target)
    );
    for (const target of targets)
      lines.push(
        `  loop guard: ${target} gets a PreToolUse hook that blocks the 4th identical call after 3 identical failures. Remove it with acc guard loop off or acc hooks install --no-loop-guard`
      );
  }
  return lines.join('\n');
}
