import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import {
  InstallError,
  adaptersFor,
  analyzeSafety,
  contentHash,
  detectInput,
  discover,
  freeName,
  loadConfig,
  loadMcpServers,
  loadRegistry,
  parseMcpInput,
  reshape,
  safeArchivePath,
  secretStore,
  unifiedDiff,
  type Candidate,
  type Clash,
  type DetectedInput,
  type InstallKind,
  type LoadMode,
  type McpServer,
  type SafetyReport,
  type SecretStore,
} from '@acc/core';
import { closeDatabase, openDatabase, removeSwitch, setLoadOverride, setSwitch, type AccDatabase } from '@acc/db';
import { accHome, readMachine, resolveAccRoot } from '../commands/engine.js';
import { filterTargetIds } from '../commands/tool-detect.js';
import { credentialKeysOf, moveServerSecrets } from './secrets.js';
import { fetchSource, fromUpload, hashFiles, latestCommit, type FetchContext, type Fetched } from './fetch.js';
import {
  entryKey,
  itemPaths,
  libraryHas,
  libraryOf,
  listLibraryTrash,
  moveToTrash,
  purgeLibraryTrash,
  readInstalledServers,
  readLedger,
  restoreFromTrash,
  upsertLedger,
  writeInstalledServers,
  writeLedger,
  type InstallScope,
  type LedgerEntry,
  type SourceInfo,
  type TrashItem,
} from './ledger.js';

/*
 * Quick install: prepare (fetch and read, writes nothing), preview (what the owner sees), install (write the library,
 * the ledger and the switches), check and update, uninstall (to the trash) and restore. Used by `acc install` and the
 * dashboard. Nothing here runs a downloaded command or script.
 */

export interface InstallContext {
  home?: string;
  accRoot?: string;
  fetch?: FetchContext;
  now?: Date;
  /** Where the credentials of an MCP server go. Default: the secret store of this machine. */
  secrets?: SecretStore;
}

const home = (ctx: InstallContext): string => ctx.home ?? accHome();
const root = (ctx: InstallContext): string => ctx.accRoot ?? resolveAccRoot(process.cwd());
const CHECK_INTERVAL_MS = 24 * 3_600_000;

export type PrepareInput = { text: string } | { files: { name: string; data: Buffer }[] };

export interface Prepared {
  token: string;
  detected: DetectedInput | { type: 'upload' };
  source: SourceInfo;
  subpath?: string;
  candidates: Candidate[];
  servers: McpServer[];
  notes: string[];
}

export async function prepareInstall(input: PrepareInput, ctx: InstallContext = {}): Promise<Prepared> {
  const token = randomBytes(8).toString('hex');
  if ('files' in input) {
    const fetched = fromUpload(input.files);
    return finishFetched(token, { type: 'upload' }, fetched);
  }
  const detected = detectInput(input.text);
  if (detected.type === 'unknown') throw new InstallError('invalid', detected.reason);
  if (detected.type === 'npx' || detected.type === 'mcp-json') {
    const parsed = parseMcpInput(detected);
    if (!parsed.ok) throw new InstallError('invalid', parsed.reason);
    const source: SourceInfo =
      detected.type === 'npx'
        ? {
            type: 'npx',
            label: detected.command.length > 60 ? `${detected.command.slice(0, 57)}...` : detected.command,
            hash: hashFiles([{ path: 'cmd', data: Buffer.from(detected.command) }]),
          }
        : { type: 'mcp-json', label: 'MCP JSON', hash: hashFiles([{ path: 'json', data: Buffer.from(detected.json) }]) };
    return { token, detected, source, candidates: [], servers: parsed.servers, notes: [] };
  }
  const fetched = await fetchSource(detected, ctx.fetch ?? {});
  return finishFetched(token, detected, fetched);
}

function finishFetched(token: string, detected: Prepared['detected'], fetched: Fetched): Prepared {
  const found = discover(fetched.files, fetched.subpath ? { subpath: fetched.subpath } : {});
  if (found.candidates.length === 0) {
    throw new InstallError(
      'no-content',
      'No skill, rule or prompt found. A skill is a folder with a SKILL.md; rules and prompts are .md files in a rules/ or prompts/ folder.'
    );
  }
  return {
    token,
    detected,
    source: fetched.source,
    ...(fetched.subpath ? { subpath: fetched.subpath } : {}),
    candidates: found.candidates,
    servers: [],
    notes: [...fetched.notes, ...found.notes],
  };
}

// ---- preview ----

export interface PreviewItem {
  key: string;
  kind: InstallKind;
  id: string;
  title: string;
  description: string;
  files: { path: string; bytes: number }[];
  tokens: number;
  tokensExtra: number;
  dropped: string[];
  warnings: string[];
  /** Enabled adapters that can carry it. */
  adapters: string[];
  clash: Clash | null;
  /** Rules and skills can be limited to workspaces; prompts and MCP servers are global. */
  scopable: boolean;
  /** MCP only: the command or URL. */
  command?: string;
}

export interface InstallPreview {
  token: string;
  source: SourceInfo;
  items: PreviewItem[];
  safety: SafetyReport;
  notes: string[];
  workspaces: { id: string; path: string }[];
}

function withDb<T>(ctx: InstallContext, fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(home(ctx), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

export function installWorkspaces(ctx: InstallContext = {}): { id: string; path: string }[] {
  if (!existsSync(path.join(home(ctx), 'acc.db'))) return [];
  return withDb(ctx, (db) => db.$sqlite.prepare('SELECT id, path FROM workspaces ORDER BY id').all() as { id: string; path: string }[]);
}

function existing(kind: InstallKind, ctx: InstallContext): Map<string, 'registry' | 'project'> {
  const accRoot = root(ctx);
  const found = new Map<string, 'registry' | 'project'>();
  if (kind === 'mcp') {
    for (const server of loadMcpServers(accRoot)) found.set(server.id, 'registry');
    for (const id of Object.keys(readInstalledServers(home(ctx)))) found.delete(id);
    return found;
  }
  const registry = loadRegistry(accRoot);
  const library = libraryOf(home(ctx));
  const inLibrary = (sourcePath: string): boolean => path.resolve(accRoot, sourcePath).startsWith(library + path.sep);
  if (kind === 'rule') for (const rule of registry.rules) if (!inLibrary(rule.sourcePath)) found.set(rule.id, rule.workspaceId ? 'project' : 'registry');
  if (kind === 'skill') for (const skill of registry.skills) if (!inLibrary(skill.sourcePath)) found.set(skill.name, 'registry');
  if (kind === 'prompt') for (const prompt of registry.prompts) if (!inLibrary(prompt.sourcePath)) found.set(prompt.id, 'registry');
  return found;
}

function clashFor(kind: InstallKind, id: string, ctx: InstallContext, taken: Map<string, 'registry' | 'project'>): Clash | null {
  const fromRegistry = taken.get(id);
  const ledger = readLedger(home(ctx)).find((item) => item.key === entryKey(kind, id));
  const inLibrary = libraryHas(home(ctx), kind, id);
  if (!fromRegistry && !inLibrary) return null;
  const names = new Set<string>([...taken.keys()]);
  for (const entry of readLedger(home(ctx))) if (entry.kind === kind) names.add(entry.id);
  return { kind, id, where: fromRegistry ?? 'library', installed: !fromRegistry && Boolean(ledger), suggestion: freeName(id, names) };
}

function enabledTargets(ctx: InstallContext): { id: string; use: string }[] {
  try {
    return loadConfig(path.join(root(ctx), 'acc.config.yaml'))
      .targets.filter((target) => filterTargetIds([target], readMachine()?.targets).length > 0)
      .map((target) => ({ id: target.id, use: target.use }));
  } catch {
    return [];
  }
}

export function buildPreview(prepared: Prepared, ctx: InstallContext = {}): InstallPreview {
  const targets = enabledTargets(ctx);
  const items: PreviewItem[] = [];
  for (const candidate of prepared.candidates) {
    const taken = existing(candidate.kind, ctx);
    items.push({
      key: entryKey(candidate.kind, candidate.id),
      kind: candidate.kind,
      id: candidate.id,
      title: candidate.title,
      description: candidate.description,
      files: candidate.files.map((file) => ({ path: file.path, bytes: file.data.length })),
      tokens: candidate.tokens,
      tokensExtra: candidate.tokensExtra,
      dropped: candidate.dropped,
      warnings: candidate.warnings,
      adapters: adaptersFor(candidate.kind, targets),
      clash: clashFor(candidate.kind, candidate.id, ctx, taken),
      scopable: candidate.kind === 'rule' || candidate.kind === 'skill',
    });
  }
  const mcpTaken = prepared.servers.length > 0 ? existing('mcp', ctx) : new Map();
  for (const server of prepared.servers) {
    items.push({
      key: entryKey('mcp', server.id),
      kind: 'mcp',
      id: server.id,
      title: server.id,
      description: server.url ? `Connects to ${server.url}` : 'Starts a local MCP server process',
      files: [],
      tokens: 0,
      tokensExtra: 0,
      dropped: [],
      warnings:
        credentialKeysOf(server).length > 0 ? [`Moves ${credentialKeysOf(server).join(', ')} into the secret store and keeps a reference in the config.`] : [],
      adapters: adaptersFor('mcp', targets),
      clash: clashFor('mcp', server.id, ctx, mcpTaken),
      scopable: false,
      command: [server.command ?? server.url ?? '', ...(server.args ?? [])].join(' ').trim(),
    });
  }
  return {
    token: prepared.token,
    source: prepared.source,
    items,
    safety: analyzeSafety(prepared.candidates, prepared.servers),
    notes: prepared.notes,
    workspaces: installWorkspaces(ctx),
  };
}

// ---- install ----

export interface InstallRequest {
  /** Keys (`skill:pdf`) to install; all when empty. */
  select?: string[];
  /** `global`, or workspace ids. */
  scope: 'global' | string[];
  loadMode: LoadMode;
  /** Install under another name: key to new id. */
  renames?: Record<string, string>;
  /** Keys whose existing library copy is replaced (moved to the trash). */
  replace?: string[];
  /** Must be true when `replace` is not empty. */
  confirmReplace?: boolean;
  dryRun?: boolean;
}

export interface InstalledRow {
  key: string;
  kind: InstallKind;
  id: string;
  paths: string[];
  replaced: boolean;
}

export interface InstallResult {
  dryRun: boolean;
  installed: InstalledRow[];
  scope: InstallScope;
  loadMode: LoadMode;
  messages: string[];
}

function writeFileSafe(base: string, relative: string, data: Buffer): void {
  const target = path.join(base, ...safeArchivePath(relative).split('/'));
  const resolved = path.resolve(target);
  if (!resolved.startsWith(path.resolve(base) + path.sep)) throw new InstallError('unsafe-path', `Refusing to write outside the library: ${relative}`);
  mkdirSync(path.dirname(resolved), { recursive: true });
  const temporary = `${resolved}.${process.pid}.tmp`;
  writeFileSync(temporary, data);
  renameSync(temporary, resolved);
}

function scopeOf(request: InstallRequest): InstallScope {
  return request.scope === 'global' ? { type: 'global' } : { type: 'workspaces', ids: [...new Set(request.scope)].sort() };
}

function switchContext(): { source: 'cli'; machineId: string } {
  return { source: 'cli', machineId: readMachine()?.machineId ?? 'local' };
}

/** Applies the workspace scope of a rule or skill: off globally, on in the chosen workspaces, plus on-demand overrides. */
function applyScope(entry: LedgerEntry, ctx: InstallContext): void {
  if (entry.kind !== 'rule' && entry.kind !== 'skill') return;
  if (entry.scope.type !== 'workspaces') return;
  const { ids } = entry.scope;
  const kind = entry.kind;
  withDb(ctx, (db) => {
    setSwitch(db, { kind, id: entry.id, workspaceId: null, state: 'off' }, switchContext());
    for (const workspaceId of ids) {
      setSwitch(db, { kind, id: entry.id, workspaceId, state: 'on' }, switchContext());
      if (entry.loadMode === 'on-demand') setLoadOverride(db, workspaceId, kind, entry.id, 'on-demand');
    }
  });
}

function clearScope(entry: LedgerEntry, ctx: InstallContext): void {
  if ((entry.kind !== 'rule' && entry.kind !== 'skill') || entry.scope.type !== 'workspaces') return;
  const { ids } = entry.scope;
  const kind = entry.kind;
  withDb(ctx, (db) => {
    for (const workspaceId of ids) {
      removeSwitch(db, { kind, id: entry.id, workspaceId }, switchContext());
      setLoadOverride(db, workspaceId, kind, entry.id, 'inherit');
    }
    removeSwitch(db, { kind, id: entry.id, workspaceId: null }, switchContext());
  });
}

function textOf(candidate: Candidate): string {
  return candidate.main;
}

function writeCandidate(candidate: Candidate, ctx: InstallContext): string[] {
  const library = libraryOf(home(ctx));
  const base = path.join(library, candidate.kind === 'skill' ? 'skills' : candidate.kind === 'rule' ? 'rules' : 'prompts');
  if (candidate.kind === 'skill') {
    for (const file of candidate.files) writeFileSafe(path.join(base, candidate.id), file.path, file.data);
  } else {
    writeFileSafe(base, `${candidate.id}.md`, Buffer.from(textOf(candidate)));
  }
  return itemPaths(candidate.kind, candidate.id);
}

export async function installPrepared(prepared: Prepared, request: InstallRequest, ctx: InstallContext = {}): Promise<InstallResult> {
  const now = ctx.now ?? new Date();
  const scope = scopeOf(request);
  const wanted = new Set(request.select ?? []);
  const chosen = (key: string): boolean => wanted.size === 0 || wanted.has(key);
  const replace = new Set(request.replace ?? []);
  if (replace.size > 0 && !request.confirmReplace) throw new InstallError('invalid', 'Replacing an installed item needs a confirmation.');
  if (scope.type === 'workspaces') {
    if (scope.ids.length === 0) throw new InstallError('invalid', 'Pick at least one workspace, or install globally.');
    const known = new Set(installWorkspaces(ctx).map((item) => item.id));
    const unknown = scope.ids.filter((id) => !known.has(id));
    if (unknown.length > 0) throw new InstallError('invalid', `Unknown workspace: ${unknown.join(', ')}`);
  }

  interface Plan {
    kind: InstallKind;
    id: string;
    candidate?: Candidate;
    server?: McpServer;
  }
  const plans: Plan[] = [];
  for (const candidate of prepared.candidates) {
    const key = entryKey(candidate.kind, candidate.id);
    if (!chosen(key)) continue;
    const id = request.renames?.[key] || candidate.id;
    const globalOnDemand = scope.type === 'global' && request.loadMode === 'on-demand';
    const shaped = id !== candidate.id || globalOnDemand ? reshape(candidate, { id, loadMode: globalOnDemand ? 'on-demand' : 'always' }) : candidate;
    plans.push({ kind: candidate.kind, id, candidate: shaped });
  }
  for (const server of prepared.servers) {
    const key = entryKey('mcp', server.id);
    if (!chosen(key)) continue;
    const id = request.renames?.[key] || server.id;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw new InstallError('invalid', `"${id}" is not a valid name: use lowercase letters, digits and dashes.`);
    plans.push({ kind: 'mcp', id, server: { ...server, id } });
  }
  if (plans.length === 0) throw new InstallError('invalid', 'Nothing is selected.');
  const seen = new Set<string>();
  for (const plan of plans) {
    const key = entryKey(plan.kind, plan.id);
    if (seen.has(key)) throw new InstallError('invalid', `Two selected items would both be called ${key}. Rename one.`);
    seen.add(key);
    if (scope.type === 'workspaces' && plan.kind !== 'rule' && plan.kind !== 'skill') {
      throw new InstallError('invalid', `${key} can only be installed globally: prompts and MCP servers have no per-workspace switch.`);
    }
  }

  // Clashes first, so nothing is written when one of them is not settled.
  const replaced = new Set<string>();
  for (const plan of plans) {
    const key = entryKey(plan.kind, plan.id);
    const taken = existing(plan.kind, ctx);
    const where = taken.get(plan.id);
    if (where)
      throw new InstallError('invalid', `${key} already exists in the ${where === 'project' ? 'project rules' : 'registry'}. Install it under another name.`);
    if (libraryHas(home(ctx), plan.kind, plan.id) || readLedger(home(ctx)).some((item) => item.key === key)) {
      if (!replace.has(key)) throw new InstallError('invalid', `${key} is already installed. Rename the new one or choose to replace it.`);
      replaced.add(key);
    }
  }

  const result: InstallResult = { dryRun: request.dryRun === true, installed: [], scope, loadMode: request.loadMode, messages: [] };
  for (const plan of plans) {
    const key = entryKey(plan.kind, plan.id);
    result.installed.push({ key, kind: plan.kind, id: plan.id, paths: itemPaths(plan.kind, plan.id), replaced: replaced.has(key) });
  }
  if (request.dryRun) {
    result.messages.push('Dry run: nothing was written.');
    return result;
  }

  for (const plan of plans) {
    const key = entryKey(plan.kind, plan.id);
    if (replaced.has(key)) {
      const old = readLedger(home(ctx)).find((item) => item.key === key);
      if (old) {
        clearScope(old, ctx);
        moveToTrash(home(ctx), old, 'replaced', now);
      } else if (plan.kind !== 'mcp') {
        // In the library but not in the ledger (put there by hand): still keep a copy.
        moveToTrash(home(ctx), manualEntry(plan.kind, plan.id, now), 'replaced', now);
      }
    }
    let entry: LedgerEntry;
    if (plan.candidate) {
      const paths = writeCandidate(plan.candidate, ctx);
      entry = {
        key,
        kind: plan.kind,
        id: plan.id,
        title: plan.candidate.title,
        description: plan.candidate.description,
        scope,
        loadMode: request.loadMode,
        source: prepared.source,
        sourceKey: entryKey(plan.kind, prepared.candidates.find((candidate) => candidate.origin === plan.candidate?.origin)?.id ?? plan.id),
        origin: plan.candidate.origin,
        installedAt: now.toISOString(),
        contentHash: contentHash(plan.candidate.main),
        tokens: plan.candidate.tokens,
        paths,
      };
    } else if (plan.server) {
      // Credentials go to the secret store; the library file keeps references only.
      const { server: safe, moved } = await moveServerSecrets(plan.server, (ctx.secrets ??= secretStore({ home: home(ctx) })));
      for (const item of moved) result.messages.push(`Moved ${item.key} of ${item.server} to the secret store as ${item.name}.`);
      const rest: Omit<McpServer, 'id'> = { ...safe };
      delete (rest as { id?: string }).id;
      writeInstalledServers(home(ctx), { ...readInstalledServers(home(ctx)), [plan.id]: rest });
      entry = {
        key,
        kind: 'mcp',
        id: plan.id,
        title: plan.id,
        description: plan.server.url ?? [plan.server.command, ...(plan.server.args ?? [])].join(' '),
        scope,
        loadMode: 'always',
        source: prepared.source,
        sourceKey: entryKey('mcp', plan.id),
        origin: plan.id,
        installedAt: now.toISOString(),
        contentHash: contentHash(JSON.stringify(rest)),
        tokens: 0,
        paths: [],
      };
    } else continue;
    upsertLedger(home(ctx), entry);
    applyScope(entry, ctx);
  }
  const names = result.installed.map((row) => row.key).join(', ');
  result.messages.push(`Installed ${names}.`);
  result.messages.push(
    scope.type === 'global'
      ? 'Run `acc sync` in each repo (or open the dashboard) to deliver it.'
      : `Run \`acc sync\` in ${scope.ids.join(', ')} to deliver it.`
  );
  return result;
}

function manualEntry(kind: InstallKind, id: string, now: Date): LedgerEntry {
  return {
    key: entryKey(kind, id),
    kind,
    id,
    title: id,
    description: '',
    scope: { type: 'global' },
    loadMode: 'always',
    source: { type: 'path', label: 'hand-placed file' },
    installedAt: now.toISOString(),
    contentHash: '',
    tokens: 0,
    paths: itemPaths(kind, id),
  };
}

// ---- list, check, update ----

export interface InstalledRow2 extends LedgerEntry {
  /** The installed text no longer matches what the installer wrote. */
  modified: boolean;
  /** The folder or file is gone from the library. */
  missing: boolean;
}

export function listInstalled(ctx: InstallContext = {}): InstalledRow2[] {
  const library = libraryOf(home(ctx));
  return readLedger(home(ctx)).map((entry) => {
    let modified = false;
    let missing = false;
    if (entry.kind === 'mcp') missing = !(entry.id in readInstalledServers(home(ctx)));
    else {
      const main =
        entry.kind === 'skill'
          ? path.join(library, 'skills', entry.id, 'SKILL.md')
          : path.join(library, entry.kind === 'rule' ? 'rules' : 'prompts', `${entry.id}.md`);
      if (!existsSync(main)) missing = true;
      else modified = contentHash(readFileSync(main, 'utf8')) !== entry.contentHash;
    }
    return { ...entry, modified, missing };
  });
}

export interface CheckOptions {
  force?: boolean;
}

/** Asks the sources whether something newer exists. At most once a day per item unless forced. */
export async function checkUpdates(options: CheckOptions = {}, ctx: InstallContext = {}): Promise<LedgerEntry[]> {
  const now = ctx.now ?? new Date();
  const entries = readLedger(home(ctx));
  const commits = new Map<string, Promise<string | undefined>>();
  const upstreamCommit = (source: SourceInfo): Promise<string | undefined> => {
    const key = `${source.owner}/${source.repo}@${source.ref ?? 'HEAD'}`;
    if (!commits.has(key)) commits.set(key, latestCommit(source.owner ?? '', source.repo ?? '', source.ref, ctx.fetch ?? {}));
    return commits.get(key)!;
  };
  const next: LedgerEntry[] = [];
  for (const entry of entries) {
    const { source } = entry;
    const fresh = entry.check && now.getTime() - Date.parse(entry.check.at) < CHECK_INTERVAL_MS;
    if (fresh && !options.force) {
      next.push(entry);
      continue;
    }
    const hasUpstream = (source.type === 'github' || source.type === 'raw') && Boolean(source.url);
    if (!hasUpstream) {
      next.push(entry);
      continue;
    }
    try {
      let upstream: string | undefined;
      let updateAvailable = false;
      if (source.owner && source.repo && source.commit) {
        upstream = await upstreamCommit(source);
        updateAvailable = Boolean(upstream && upstream !== source.commit);
        if (!upstream) throw new Error('Could not reach GitHub.');
      } else if (source.type === 'raw' && source.url) {
        const fetched = await fetchSource({ type: 'raw', url: source.url, name: path.basename(new URL(source.url).pathname) }, ctx.fetch ?? {});
        upstream = fetched.source.hash;
        updateAvailable = Boolean(upstream && source.hash && upstream !== source.hash);
      }
      next.push({ ...entry, check: { at: now.toISOString(), ...(upstream ? { upstream } : {}), updateAvailable } });
    } catch (error) {
      next.push({ ...entry, check: { at: now.toISOString(), updateAvailable: false, error: error instanceof Error ? error.message : 'Check failed' } });
    }
  }
  writeLedger(home(ctx), next);
  return next;
}

export interface UpdatePlan {
  key: string;
  from: string;
  to: string;
  /** Per file: the diff of the installed file against the new one. */
  files: { path: string; change: 'changed' | 'added' | 'removed'; diff: string; truncated: boolean }[];
  /** True when the installed copy was edited by hand: the update would drop those edits (a copy goes to the trash). */
  modified: boolean;
  prepared: Prepared;
  candidate: Candidate;
}

function sourceInput(source: SourceInfo): DetectedInput {
  if (source.type === 'github' && source.owner && source.repo) {
    return {
      type: 'github',
      owner: source.owner,
      repo: source.repo,
      ...(source.ref ? { ref: source.ref } : {}),
      ...(source.subpath ? { subpath: source.subpath } : {}),
    };
  }
  if (source.type === 'raw' && source.url) return detectInput(source.url);
  throw new InstallError('invalid', 'This item has no source to update from.');
}

function shortVersion(source: SourceInfo): string {
  return source.commit ? source.commit.slice(0, 7) : (source.hash ?? 'unknown').slice(0, 7);
}

export async function planUpdate(key: string, ctx: InstallContext = {}): Promise<UpdatePlan> {
  const entry = readLedger(home(ctx)).find((item) => item.key === key);
  if (!entry) throw new InstallError('invalid', `${key} was not installed with quick install.`);
  if (entry.kind === 'mcp' || (entry.source.type !== 'github' && entry.source.type !== 'raw'))
    throw new InstallError('invalid', `${key} has no upstream to update from.`);
  const fetched = await fetchSource(sourceInput(entry.source), ctx.fetch ?? {});
  const found = discover(fetched.files, fetched.subpath ? { subpath: fetched.subpath } : {});
  const candidate =
    found.candidates.find((item) => entryKey(item.kind, item.id) === (entry.sourceKey ?? entry.key)) ??
    found.candidates.find((item) => item.origin === entry.origin && item.kind === entry.kind);
  if (!candidate) throw new InstallError('no-content', `${key} is no longer in the source.`);
  const prepared: Prepared = {
    token: randomBytes(8).toString('hex'),
    detected: sourceInput(entry.source),
    source: fetched.source,
    ...(fetched.subpath ? { subpath: fetched.subpath } : {}),
    candidates: found.candidates,
    servers: [],
    notes: found.notes,
  };
  const shaped = reshape(candidate, { id: entry.id, loadMode: entry.scope.type === 'global' && entry.loadMode === 'on-demand' ? 'on-demand' : 'always' });
  const library = libraryOf(home(ctx));
  const diskFiles = new Map<string, string>();
  const base = entry.kind === 'skill' ? path.join(library, 'skills', entry.id) : path.join(library, entry.kind === 'rule' ? 'rules' : 'prompts');
  if (entry.kind === 'skill') {
    for (const file of shaped.files) {
      const full = path.join(base, ...file.path.split('/'));
      if (existsSync(full)) diskFiles.set(file.path, readFileSync(full, 'utf8'));
    }
    // Files that exist on disk but not in the new version.
    for (const old of listSkillFiles(base)) if (!diskFiles.has(old.path)) diskFiles.set(old.path, old.text);
  } else {
    const full = path.join(base, `${entry.id}.md`);
    if (existsSync(full)) diskFiles.set(shaped.files[0]!.path, readFileSync(full, 'utf8'));
  }
  const files: UpdatePlan['files'] = [];
  const newPaths = new Set(shaped.files.map((file) => file.path));
  for (const file of shaped.files) {
    const before = diskFiles.get(file.path);
    const after = file.data.toString('utf8');
    if (before === undefined) files.push({ path: file.path, change: 'added', ...diffFields('', after) });
    else if (before !== after) files.push({ path: file.path, change: 'changed', ...diffFields(before, after) });
  }
  for (const [filePath, text] of diskFiles) if (!newPaths.has(filePath)) files.push({ path: filePath, change: 'removed', ...diffFields(text, '') });
  const mainOnDisk = [...diskFiles.entries()].find(([filePath]) => filePath === shaped.files[0]?.path)?.[1];
  return {
    key,
    from: shortVersion(entry.source),
    to: shortVersion(fetched.source),
    files,
    modified: mainOnDisk !== undefined && contentHash(mainOnDisk) !== entry.contentHash,
    prepared,
    candidate: shaped,
  };
}

function diffFields(before: string, after: string): { diff: string; truncated: boolean } {
  const result = unifiedDiff(before, after);
  return { diff: result.text, truncated: result.truncated };
}

function listSkillFiles(base: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string, rel: string): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const full = path.join(dir, name);
      const next = rel ? `${rel}/${name}` : name;
      if (statSync(full).isDirectory()) walk(full, next);
      else out.push({ path: next, text: readFileSync(full, 'utf8') });
    }
  };
  walk(base, '');
  return out;
}

/** Replaces the installed item with the planned version. The old copy goes to the trash. */
export async function applyUpdate(plan: UpdatePlan, ctx: InstallContext = {}): Promise<LedgerEntry> {
  const now = ctx.now ?? new Date();
  const entry = readLedger(home(ctx)).find((item) => item.key === plan.key);
  if (!entry) throw new InstallError('invalid', `${plan.key} is no longer installed.`);
  moveToTrash(home(ctx), entry, 'updated', now);
  writeCandidate(plan.candidate, ctx);
  const next: LedgerEntry = {
    ...entry,
    description: plan.candidate.description,
    source: plan.prepared.source,
    contentHash: contentHash(plan.candidate.main),
    tokens: plan.candidate.tokens,
    updatedAt: now.toISOString(),
  };
  delete next.check;
  upsertLedger(home(ctx), next);
  // The switches and overrides are keyed by id and were not touched: the scope stays as it was.
  return next;
}

// ---- remove, trash ----

export function uninstall(key: string, ctx: InstallContext = {}): { trashId: string; entry: LedgerEntry } {
  const entry = readLedger(home(ctx)).find((item) => item.key === key);
  if (!entry) throw new InstallError('invalid', `${key} was not installed with quick install, so it is not removed here.`);
  purgeLibraryTrash(home(ctx), ctx.now);
  clearScope(entry, ctx);
  const trashId = moveToTrash(home(ctx), entry, 'removed', ctx.now);
  return { trashId, entry };
}

export function trashList(ctx: InstallContext = {}): TrashItem[] {
  purgeLibraryTrash(home(ctx), ctx.now);
  return listLibraryTrash(home(ctx));
}

export function trashRestore(id: string, ctx: InstallContext = {}): LedgerEntry {
  const entry = restoreFromTrash(home(ctx), id, ctx.now);
  applyScope(entry, ctx);
  return entry;
}

export function trashPurge(ctx: InstallContext = {}, all = false): string[] {
  return purgeLibraryTrash(home(ctx), ctx.now, all);
}
