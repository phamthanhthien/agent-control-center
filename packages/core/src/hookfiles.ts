import type { HooksFormat } from './events.js';

/** Fragment an adapter renders: only ACC's own entries. Cursor, Claude and Codex use an event map; Kiro uses a list. */
export type HooksFragment = Record<string, unknown>;

type Json = Record<string, unknown>;

const ACC_MARKERS = ['acc-hook.mjs', 'resync.js'];

/** True when a hook command line belongs to ACC (spec-phase1 §10.1). */
export function isAccHookCommand(command: string): boolean {
  return ACC_MARKERS.some((marker) => command.includes(marker));
}

function isObject(value: unknown): value is Json {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function entryCommand(entry: unknown): string {
  if (!isObject(entry)) return '';
  const command = typeof entry.command === 'string' ? entry.command : '';
  const args = Array.isArray(entry.args) ? entry.args.filter((item): item is string => typeof item === 'string').join(' ') : '';
  return `${command} ${args}`;
}

export type HookKind = 'telemetry' | 'resync';
const ALL_KINDS: HookKind[] = ['telemetry', 'resync'];

function commandOf(entry: Json): string {
  const action = entry.action;
  const nested = isObject(action) && typeof action.command === 'string' ? action.command : '';
  return `${entryCommand(entry)} ${nested}`;
}

/** Which ACC feature owns a hook entry. Null means the entry belongs to the user. */
function kindOf(entry: unknown): HookKind | null {
  if (!isObject(entry)) return null;
  const command = commandOf(entry);
  if (command.includes('acc-hook.mjs')) return 'telemetry';
  if (command.includes('resync.js')) return 'resync';
  return typeof entry.name === 'string' && entry.name.startsWith('acc-') ? 'resync' : null;
}

function owned(entry: unknown, kinds: readonly HookKind[]): boolean {
  const kind = kindOf(entry);
  return kind !== null && kinds.includes(kind);
}

function kindsIn(fragment: HooksFragment): HookKind[] {
  const found = new Set<HookKind>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (isObject(value)) {
      const kind = kindOf(value);
      if (kind) found.add(kind);
      Object.values(value).forEach(visit);
    }
  };
  visit(fragment);
  return found.size > 0 ? [...found] : ALL_KINDS;
}

function parseExisting(existing: string): Json {
  if (!existing.trim()) return {};
  const parsed: unknown = JSON.parse(existing);
  if (!isObject(parsed)) throw new Error('Hook file is not a JSON object');
  return parsed;
}

function stripAccFromGroup(group: unknown, kinds: readonly HookKind[]): unknown | null {
  if (!isObject(group) || !Array.isArray(group.hooks)) return group;
  const kept = group.hooks.filter((entry) => !owned(entry, kinds));
  if (kept.length === group.hooks.length) return group;
  return kept.length === 0 ? null : { ...group, hooks: kept };
}

/** Event maps whose entries sit directly in the list (Cursor, kiro-cli agent). Claude and Codex nest them one level deeper. */
function isFlat(format: HooksFormat): boolean {
  return format === 'cursor-v1' || format === 'kiro-agent';
}

/** Keys ACC puts in a dedicated agent file it creates itself. A file with nothing else left is ACC's alone. */
const AGENT_SKELETON = ['name', 'description', 'tools', 'allowedTools', 'includeMcpJson', 'resources', 'prompt'];

function stripEventMap(format: HooksFormat, map: Json, kinds: readonly HookKind[]): Json {
  const out: Json = {};
  for (const [event, list] of Object.entries(map)) {
    if (!Array.isArray(list)) {
      out[event] = list;
      continue;
    }
    const kept = isFlat(format)
      ? list.filter((entry) => !owned(entry, kinds))
      : list.map((group) => stripAccFromGroup(group, kinds)).filter((group) => group !== null);
    if (kept.length > 0 || list.length === 0) out[event] = kept;
  }
  return out;
}

function withoutKeys(value: Json, keys: string[]): Json {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

function stringify(value: Json): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Append ACC entries after the user's. Removes older ACC entries first so the merge is idempotent. */
export function mergeHooksFile(existing: string, format: HooksFormat, fragment: HooksFragment): string {
  const parsed = parseExisting(existing);
  const kinds = kindsIn(fragment);
  if (format === 'kiro-v1') {
    const current = Array.isArray(parsed.hooks) ? parsed.hooks : [];
    const added = Array.isArray(fragment.hooks) ? fragment.hooks : [];
    const rest = withoutKeys(parsed, ['version', 'hooks']);
    return stringify({
      version: typeof parsed.version === 'string' ? parsed.version : 'v1',
      ...rest,
      hooks: [...current.filter((entry) => !owned(entry, kinds)), ...added],
    });
  }
  const currentMap = isObject(parsed.hooks) ? parsed.hooks : {};
  const stripped = stripEventMap(format, currentMap, kinds);
  const added = isObject(fragment.hooks) ? fragment.hooks : {};
  for (const [event, list] of Object.entries(added)) {
    const base = Array.isArray(stripped[event]) ? (stripped[event] as unknown[]) : [];
    stripped[event] = [...base, ...(Array.isArray(list) ? list : [])];
  }
  const rest = withoutKeys(parsed, ['version', 'hooks']);
  if (format === 'cursor-v1') return stringify({ version: parsed.version ?? 1, ...rest, hooks: stripped });
  // Agent file: a new file gets ACC's skeleton (name, tools, …); an existing one keeps every key the user set.
  if (format === 'kiro-agent') return stringify({ ...(existing.trim() ? {} : withoutKeys(fragment, ['hooks'])), ...rest, hooks: stripped });
  return stringify({ ...rest, hooks: stripped });
}

/** Remove every ACC entry. Returns null when nothing but ACC's skeleton is left, so the caller can delete the file. */
export function removeAccHooks(existing: string, format: HooksFormat, kinds: readonly HookKind[] = ALL_KINDS): string | null {
  const parsed = parseExisting(existing);
  const { version, hooks, ...rest } = parsed;
  if (format === 'kiro-v1') {
    const kept = (Array.isArray(hooks) ? hooks : []).filter((entry) => !owned(entry, kinds));
    if (kept.length === 0 && Object.keys(rest).length === 0) return null;
    return stringify({ ...(version === undefined ? {} : { version }), ...rest, hooks: kept });
  }
  const kept = stripEventMap(format, isObject(hooks) ? hooks : {}, kinds);
  const onlySkeleton = format === 'kiro-agent' && Object.keys(rest).every((key) => AGENT_SKELETON.includes(key));
  if (Object.keys(kept).length === 0 && (Object.keys(rest).length === 0 || onlySkeleton)) return null;
  const head = version === undefined ? {} : { version };
  return stringify({ ...head, ...rest, ...(hooks === undefined && Object.keys(kept).length === 0 ? {} : { hooks: kept }) });
}

/** Number of ACC entries in a hook file. */
export function hooksFileEntryCount(existing: string, format: HooksFormat, kinds: readonly HookKind[] = ALL_KINDS): number {
  let parsed: Json;
  try {
    parsed = parseExisting(existing);
  } catch {
    return 0;
  }
  if (format === 'kiro-v1') return (Array.isArray(parsed.hooks) ? parsed.hooks : []).filter((entry) => owned(entry, kinds)).length;
  let count = 0;
  for (const list of Object.values(isObject(parsed.hooks) ? parsed.hooks : {})) {
    if (!Array.isArray(list)) continue;
    if (isFlat(format)) count += list.filter((entry) => owned(entry, kinds)).length;
    else for (const group of list) if (isObject(group) && Array.isArray(group.hooks)) count += group.hooks.filter((entry) => owned(entry, kinds)).length;
  }
  return count;
}
