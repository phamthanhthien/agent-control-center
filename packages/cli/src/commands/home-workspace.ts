import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { homeConfigSchema, homeWorkspaceSchema, loadTools, manifestSwitches, matchManifest, normalizeRemote, type ManifestDefaults } from '@acc/core';
import type { WorkspaceHomeRow } from '@acc/db';
import { accHome, readMachine, resolveAccRoot } from './engine.js';
import { cliDb, hasDatabase } from './cli-db.js';
import type { HomeResetValues, HomeState } from './cli-db-home.js';
import { defaultsOf, gitRemotes, identityOf, readHomeSources, resolveHome, type HomeMatch, type HomeSource } from './home-match.js';
import { DETECTABLE_TARGETS } from './tool-detect.js';

/*
 * `acc home status|attach|detach|reset|init` (docs/design/home-repo.md §3.2, §4.2). Reads the added homes and the
 * choices stored for a workspace; the only writes are the `workspace_homes` row, the manifest values of `reset`, and
 * the files `init` creates in a new folder.
 */

interface Target {
  id: string;
  path: string;
  registered: boolean;
}

/** A registered workspace by id or folder, or (for a read-only command) any existing folder. */
async function resolveTarget(arg: string | undefined, options: { needRegistered: boolean }): Promise<Target> {
  const wanted = arg ?? process.cwd();
  const row = hasDatabase(accHome()) ? await cliDb(accHome(), 'workspaceResolve', { target: wanted }) : null;
  if (row) return { id: row.id, path: row.path, registered: true };
  if (!options.needRegistered && existsSync(wanted) && statSync(wanted).isDirectory()) {
    const folder = path.resolve(wanted);
    return { id: path.basename(folder), path: folder, registered: false };
  }
  throw new Error(`Unknown workspace: ${wanted}. Register it first with acc sync <repo>.`);
}

async function stateOf(id: string): Promise<HomeState | null> {
  return hasDatabase(accHome()) ? cliDb(accHome(), 'homeState', { workspaceId: id }) : null;
}

export interface HomeDifference {
  field: string;
  manifest: string;
  here: string;
}

export interface HomeStatus {
  workspace: { id: string; path: string; registered: boolean };
  home: { homeId: string; manifestId: string; matchedBy: string; file: string; recorded: boolean } | null;
  team?: string;
  group?: string;
  differences: HomeDifference[];
  warnings: string[];
}

const list = (items: string[]): string => (items.length > 0 ? [...items].sort().join(', ') : 'none');

/** Fields where the choices stored on this machine differ from the manifest (§3.2). A field the manifest leaves out is never listed. */
export function differencesOf(values: ManifestDefaults, state: HomeState | null, workspaceId: string): HomeDifference[] {
  const diffs: HomeDifference[] = [];
  const unset = 'not set (acc sync applies the manifest)';
  if (values.profile !== undefined) {
    const here = state?.workspace?.profileId ?? null;
    if (here !== values.profile) diffs.push({ field: 'profile', manifest: values.profile, here: here ?? unset });
  }
  if (values.contentMode !== undefined) {
    const here = state?.workspace?.contentMode;
    if (here !== undefined && here !== values.contentMode) diffs.push({ field: 'contentMode', manifest: values.contentMode, here });
  }
  if (values.tools !== undefined) {
    const stored = state?.tools ?? {};
    if (Object.keys(stored).length === 0) diffs.push({ field: 'tools', manifest: list(values.tools), here: unset });
    else {
      const on = Object.entries(stored)
        .filter(([, enabled]) => enabled)
        .map(([id]) => id);
      if (list(on) !== list(values.tools)) diffs.push({ field: 'tools', manifest: list(values.tools), here: list(on) });
    }
  }
  for (const item of manifestSwitches(values)) {
    const own = state?.switches.find((entry) => entry.kind === item.kind && entry.artifactId === item.id && entry.workspaceId === workspaceId);
    if (!own) diffs.push({ field: `${item.kind} ${item.id}`, manifest: item.state, here: unset });
    else if (own.state !== item.state) diffs.push({ field: `${item.kind} ${item.id}`, manifest: item.state, here: own.state });
  }
  if (values.targets !== undefined) {
    const chosen = readMachine()?.targets;
    const off = chosen ? values.targets.filter((target) => (DETECTABLE_TARGETS as readonly string[]).includes(target) && !chosen.includes(target)) : [];
    if (off.length > 0)
      diffs.push({ field: 'targets', manifest: list(values.targets), here: `${list(off)} not chosen on this machine (machine.yaml targets), so not written` });
  }
  return diffs;
}

/** The home of one workspace and how this machine differs from its manifest. */
export async function homeStatus(arg: string | undefined): Promise<HomeStatus> {
  const target = await resolveTarget(arg, { needRegistered: false });
  const state = target.registered ? await stateOf(target.id) : null;
  const resolution = resolveHome(target.path, state?.home ?? null);
  const status: HomeStatus = { workspace: target, home: null, differences: [], warnings: resolution.warnings };
  const match = resolution.match;
  if (!match) return status;
  const values = defaultsOf(match);
  status.home = {
    homeId: match.entry.id,
    manifestId: match.manifest.id,
    matchedBy: match.matchedBy,
    file: match.file,
    recorded: state?.home?.homeId === match.entry.id && state.home.manifestId === match.manifest.id,
  };
  if (values.team) status.team = values.team;
  if (values.group) status.group = values.group;
  status.differences = differencesOf(values, state, target.id);
  return status;
}

export function formatHomeStatus(status: HomeStatus): string {
  const lines = [`workspace ${status.workspace.id}  ${status.workspace.path}${status.workspace.registered ? '' : '  (not registered yet)'}`];
  for (const warning of status.warnings) lines.push(`  warn ${warning}`);
  if (!status.home) {
    lines.push('  home: none. No manifest in an added home matches this repo (see acc home list, acc home attach).');
    return `${lines.join('\n')}\n`;
  }
  const home = status.home;
  lines.push(
    `  home ${home.homeId}, manifest ${home.manifestId} (${home.file}), matched by ${home.matchedBy}${home.recorded ? '' : '; recorded by the next acc sync'}`
  );
  if (status.group) lines.push(`  group: ${status.group}`);
  if (status.team) lines.push(`  team: ${status.team} (applied by team mode)`);
  if (status.differences.length === 0) lines.push('  this machine matches the manifest');
  else {
    lines.push('  this machine differs from the manifest:');
    for (const diff of status.differences) lines.push(`    ${diff.field}: manifest ${diff.manifest}, here ${diff.here}`);
    lines.push(`  acc home reset ${status.workspace.id} takes the manifest values again.`);
  }
  return `${lines.join('\n')}\n`;
}

/** One line per registered workspace: which home it uses. */
export async function homeOverview(): Promise<
  { workspace: string; home: string | null; manifest: string | null; matchedBy: string | null; differences: number }[]
> {
  if (!hasDatabase(accHome())) return [];
  const { workspaces } = await cliDb(accHome(), 'homeOverview', {});
  const rows = [];
  for (const workspace of workspaces) {
    const status = await homeStatus(workspace.id);
    rows.push({
      workspace: workspace.id,
      home: status.home?.homeId ?? null,
      manifest: status.home?.manifestId ?? null,
      matchedBy: status.home?.matchedBy ?? null,
      differences: status.differences.length,
    });
  }
  return rows;
}

export function formatHomeOverview(rows: Awaited<ReturnType<typeof homeOverview>>): string {
  if (rows.length === 0) return 'no registered workspaces\n';
  return `${rows
    .map((row) =>
      row.home
        ? `${row.workspace}  ${row.home}/${row.manifest}  by ${row.matchedBy}${row.differences > 0 ? `  ${row.differences} differences` : ''}`
        : `${row.workspace}  no home`
    )
    .join('\n')}\n`;
}

/** The manifest of `source` that describes the repo: the one named, else the one that matches, else one with the workspace's id. */
function pickManifest(source: HomeSource, target: Target, manifestId: string | undefined): HomeMatch {
  const make = (item: HomeSource['manifests'][number], matchedBy: HomeMatch['matchedBy']): HomeMatch => ({
    entry: source.entry,
    config: source.config,
    manifest: item.manifest,
    file: item.file,
    matchedBy,
  });
  const ids = source.manifests.map((item) => item.manifest.id);
  if (manifestId) {
    const found = source.manifests.find((item) => item.manifest.id === manifestId);
    if (!found) throw new Error(`Home ${source.entry.id} has no manifest ${manifestId}. It has: ${list(ids)}.`);
    return make(found, 'manual');
  }
  const outcome = matchManifest(
    source.manifests.map((item) => ({ homeId: source.entry.id, manifest: item.manifest, data: item })),
    identityOf(target.path, [source])
  );
  if (outcome.kind === 'matched') return make(outcome.candidate.data, 'manual');
  if (outcome.kind === 'ambiguous')
    throw new Error(
      `${target.id} matches several manifests of ${source.entry.id} (${outcome.candidates.map((item) => item.manifest.id).join(', ')}). Pick one with --manifest <id>.`
    );
  const same = source.manifests.find((item) => item.manifest.id === target.id);
  if (same) return make(same, 'manual');
  throw new Error(`No manifest of home ${source.entry.id} matches ${target.id}. Pass --manifest <id>; it has: ${list(ids)}.`);
}

/** `acc home attach <workspace> <home>`: use this home for the workspace, whatever the automatic match says. */
export async function attachHome(workspace: string, homeId: string, manifestId: string | undefined): Promise<string> {
  const target = await resolveTarget(workspace, { needRegistered: true });
  const source = readHomeSources().find((item) => item.entry.id === homeId);
  if (!source) throw new Error(`Unknown home: ${homeId}. See acc home list (a home whose folder or acc.home.yaml cannot be read does not count).`);
  const match = pickManifest(source, target, manifestId);
  const row: WorkspaceHomeRow = await cliDb(accHome(), 'homeAttach', {
    workspaceId: target.id,
    homeId,
    manifestId: match.manifest.id,
    ...(source.entry.sha ? { sha: source.entry.sha } : {}),
  });
  return `attached ${target.id} to ${row.homeId}/${row.manifestId}. It stays until acc home detach ${target.id}. Run acc sync ${target.path} to apply it.\n`;
}

/** `acc home detach <workspace>`: forget the recorded match. */
export async function detachHome(workspace: string): Promise<string> {
  const target = await resolveTarget(workspace, { needRegistered: true });
  const removed = await cliDb(accHome(), 'homeDetach', { workspaceId: target.id });
  const again = resolveHome(target.path, null).match;
  const lines = [
    removed ? `detached ${target.id} from its home. Values already applied stay as they are.` : `${target.id} has no home recorded. Nothing to detach.`,
  ];
  if (again)
    lines.push(
      `It still matches ${again.entry.id}/${again.manifest.id} by ${again.matchedBy}, so the next acc sync records it again. To stop that, change match in the manifest or run acc home remove ${again.entry.id}.`
    );
  return `${lines.join('\n')}\n`;
}

/** `acc home reset <workspace>`: write the manifest's profile, tools and switches into acc.db again. */
export async function resetHome(workspace: string): Promise<string> {
  const target = await resolveTarget(workspace, { needRegistered: true });
  const state = await stateOf(target.id);
  const resolution = resolveHome(target.path, state?.home ?? null);
  if (!resolution.match) throw new Error(`${target.id} has no home to reset to.${resolution.warnings.length > 0 ? `\n${resolution.warnings.join('\n')}` : ''}`);
  const values = defaultsOf(resolution.match);
  const notes: string[] = [];
  const input: HomeResetValues = { workspaceId: target.id, machineId: readMachine()?.machineId ?? 'unknown' };
  if (values.profile) input.profile = values.profile;
  if (values.tools) {
    const known = loadTools(resolveAccRoot(target.path)).map((def) => def.id);
    for (const id of values.tools.filter((tool) => !known.includes(tool))) notes.push(`tool ${id} is not in the registry: skipped`);
    input.tools = Object.fromEntries(known.map((id) => [id, values.tools?.includes(id) === true]));
  }
  const switches = manifestSwitches(values);
  if (switches.length > 0) input.switches = switches;
  const changed: string[] = await cliDb(accHome(), 'homeReset', { values: input });
  const lines = [
    `reset ${target.id} to ${resolution.match.entry.id}/${resolution.match.manifest.id}: ${changed.length > 0 ? `changed ${changed.join(', ')}` : 'nothing differed'}`,
    ...notes.map((note) => `  ${note}`),
  ];
  if (values.targets || values.contentMode) lines.push('  targets and contentMode are read from the manifest at every sync, so they have nothing to reset.');
  if (changed.length > 0) lines.push(`Run acc sync ${target.path} to write the files.`);
  return `${lines.join('\n')}\n`;
}

const kebab = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/**
 * `acc home init <dir>`: a starter home with `acc.home.yaml` and one manifest per registered workspace (its git remotes,
 * folder name, profile and enabled tools). Nothing existing is overwritten. The folder is not added: run `acc home add`.
 */
export async function initHome(dirInput: string, options: { id?: string } = {}): Promise<string> {
  const dir = path.resolve(dirInput);
  if (existsSync(path.join(dir, 'acc.home.yaml'))) throw new Error(`${dir} already has an acc.home.yaml. Edit it, or pick another folder.`);
  if (existsSync(dir) && !statSync(dir).isDirectory()) throw new Error(`Not a folder: ${dir}`);
  const id = options.id ?? kebab(path.basename(dir));
  const config = homeConfigSchema.safeParse({ schemaVersion: 1, id });
  if (!config.success) throw new Error(`${id || '(empty)'} is not a valid home id: use lowercase letters, digits and dashes (--id <id>).`);
  const overview = hasDatabase(accHome()) ? await cliDb(accHome(), 'homeOverview', {}) : { workspaces: [], homes: [] };
  const notes: string[] = [];
  const written: string[] = [];
  const claimed = new Set<string>();
  const manifests: { id: string; text: string }[] = [];
  for (const workspace of overview.workspaces.filter((item) => !item.disabled)) {
    const manifestId = kebab(workspace.id);
    if (!manifestId || manifests.some((item) => item.id === manifestId)) {
      notes.push(`skipped ${workspace.id}: no unique manifest id`);
      continue;
    }
    const remotes: string[] = [];
    for (const raw of gitRemotes(workspace.path)) {
      const key = normalizeRemote(raw);
      if (!key) continue;
      if (claimed.has(key)) notes.push(`${workspace.id}: remote ${key} already belongs to another manifest, left out`);
      else {
        claimed.add(key);
        remotes.push(key);
      }
    }
    const state = await stateOf(workspace.id);
    const tools = Object.entries(state?.tools ?? {})
      .filter(([, on]) => on)
      .map(([tool]) => tool)
      .sort();
    const manifest = {
      id: manifestId,
      match: { ...(remotes.length > 0 ? { remotes } : {}), folder: path.basename(workspace.path) },
      ...(workspace.profileId ? { profile: workspace.profileId } : {}),
      ...(tools.length > 0 ? { tools } : {}),
    };
    const checked = homeWorkspaceSchema.safeParse(manifest);
    if (!checked.success) {
      notes.push(`skipped ${workspace.id}: ${checked.error.issues.map((issue) => issue.message).join('; ')}`);
      continue;
    }
    manifests.push({ id: manifestId, text: stringifyYaml(manifest) });
  }
  mkdirSync(path.join(dir, 'workspaces'), { recursive: true });
  writeFileSync(path.join(dir, 'acc.home.yaml'), stringifyYaml(config.data));
  written.push('acc.home.yaml');
  for (const manifest of manifests) {
    const file = path.join(dir, 'workspaces', `${manifest.id}.yaml`);
    if (existsSync(file)) {
      notes.push(`kept workspaces/${manifest.id}.yaml: it already exists`);
      continue;
    }
    writeFileSync(file, manifest.text);
    written.push(`workspaces/${manifest.id}.yaml`);
  }
  const lines = [`home ${id} written to ${dir}`, ...written.map((file) => `  ${file}`), ...notes.map((note) => `  note: ${note}`)];
  lines.push(`Commit it to a git repo, then on each machine: acc home add ${dir}`);
  return `${lines.join('\n')}\n`;
}
