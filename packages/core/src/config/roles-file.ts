import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isMap, parseDocument, type Document } from 'yaml';
import { rolesFileSchema, type RoleLayer, type RolesFile, type RoleTool } from './role-schema.js';
import { normalizeNewlines } from './hash.js';

/** `<ACC_HOME>/roles.yaml`: personal role overrides. Next to `acc.db`, never in a repo and never in the registry. */
export function rolesFilePath(env: Record<string, string | undefined> = process.env): string {
  return path.join(env.ACC_HOME ?? path.join(homedir(), '.acc'), 'roles.yaml');
}

export interface RolesLoad {
  file: string;
  /** Null when the file is missing, empty or invalid. Readers then use the built-in and registry layers only. */
  data: RolesFile | null;
  error?: string;
}

function describeIssues(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((issue) => `${issue.path.map(String).join('.') || '(file)'}: ${issue.message}`).join('; ');
}

/** Read and validate `roles.yaml`. A broken file is reported and ignored as a whole, never merged partly. */
export function loadRoleOverrides(env: Record<string, string | undefined> = process.env): RolesLoad {
  const file = rolesFilePath(env);
  if (!existsSync(file)) return { file, data: null };
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    return { file, data: null, error: `cannot read ${file}: ${error instanceof Error ? error.message : String(error)}` };
  }
  const document = parseDocument(text);
  if (document.errors.length > 0) return { file, data: null, error: `${file}: ${document.errors[0]?.message ?? 'invalid YAML'}` };
  const value: unknown = document.toJS();
  if (value === null || value === undefined) return { file, data: null };
  const parsed = rolesFileSchema.safeParse(value);
  if (!parsed.success) return { file, data: null, error: `${file}: ${describeIssues(parsed.error)}` };
  return { file, data: parsed.data };
}

export function writeFileAtomic(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, text, { mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows has no Unix modes.
  }
}

export interface EditResult {
  file: string;
  data: RolesFile;
  changed: boolean;
}

/**
 * Change `roles.yaml` through its YAML document (comments stay), validate the result, then write it atomically with
 * LF line endings. An invalid result, or a `check` that returns a message, leaves the file as it was and throws.
 */
export function editRolesFile(
  mutate: (document: Document) => void,
  options: { env?: Record<string, string | undefined>; check?: (data: RolesFile) => string | null; dryRun?: boolean } = {}
): EditResult {
  const env = options.env ?? process.env;
  const file = rolesFilePath(env);
  const before = existsSync(file) ? normalizeNewlines(readFileSync(file, 'utf8')) : '';
  const document = parseDocument(before.trim() === '' ? 'schemaVersion: 1\n' : before);
  if (document.errors.length > 0) throw new Error(`${file}: ${document.errors[0]?.message ?? 'invalid YAML'}`);
  mutate(document);
  const parsed = rolesFileSchema.safeParse(document.toJS());
  if (!parsed.success) throw new Error(describeIssues(parsed.error));
  const problem = options.check?.(parsed.data);
  if (problem) throw new Error(problem);
  const after = normalizeNewlines(String(document));
  const changed = after !== before;
  if (changed && !options.dryRun) writeFileAtomic(file, after);
  return { file, data: parsed.data, changed };
}

export interface LayerTarget {
  /** Workspace id for the workspace layer; without it the machine layer. */
  workspaceId?: string;
  /** Write into `overrides.<tool>` of the role. */
  tool?: RoleTool;
}

function rolePath(name: string, target: LayerTarget): string[] {
  const base = target.workspaceId ? ['workspaces', target.workspaceId, 'roles', name] : ['roles', name];
  return target.tool ? [...base, 'overrides', target.tool] : base;
}

/** Remove maps that a deletion left empty, from the deepest one up, up to the first level key. */
function pruneEmpty(document: Document, pathParts: string[]): void {
  for (let length = pathParts.length; length >= 1; length -= 1) {
    const node = document.getIn(pathParts.slice(0, length), true);
    if (node === undefined) continue;
    if (isMap(node) && node.items.length === 0) document.deleteIn(pathParts.slice(0, length));
    else return;
  }
}

/** Set fields of one role in one layer. A value of `undefined` is skipped. */
export function setRoleFields(
  name: string,
  fields: Partial<RoleLayer> | Record<string, unknown>,
  target: LayerTarget = {},
  options: { env?: Record<string, string | undefined>; check?: (data: RolesFile) => string | null; dryRun?: boolean } = {}
): EditResult {
  const base = rolePath(name, target);
  return editRolesFile((document) => {
    for (const [key, value] of Object.entries(fields)) if (value !== undefined) document.setIn([...base, key], value);
  }, options);
}

/** Remove fields from one layer of a role. Without field names, the whole entry of that layer goes. */
export function unsetRoleFields(
  name: string,
  fields: readonly string[],
  target: LayerTarget = {},
  options: { env?: Record<string, string | undefined>; check?: (data: RolesFile) => string | null; dryRun?: boolean } = {}
): EditResult {
  const base = rolePath(name, target);
  return editRolesFile((document) => {
    // `deleteIn` throws when a parent is missing, so only existing keys are deleted.
    if (fields.length === 0) {
      if (document.hasIn(base)) document.deleteIn(base);
    } else for (const field of fields) if (document.hasIn([...base, field])) document.deleteIn([...base, field]);
    pruneEmpty(document, base);
  }, options);
}

/** Turn Claude Code agent export on or off for a workspace, with an optional subset of roles. */
export function setWorkspaceExport(
  workspaceId: string,
  on: boolean,
  only: readonly string[] | undefined,
  options: { env?: Record<string, string | undefined>; dryRun?: boolean } = {}
): EditResult {
  return editRolesFile((document) => {
    document.setIn(['workspaces', workspaceId, 'export', 'claude-code'], on);
    if (only !== undefined) {
      if (only.length > 0) document.setIn(['workspaces', workspaceId, 'only'], [...only]);
      else document.deleteIn(['workspaces', workspaceId, 'only']);
    }
  }, options);
}
