import { contentHash } from './hash.js';
import { hasBetween, replaceBetween } from '../text/linear.js';
import type { HooksFormat } from '../registry/events.js';
import { mergeHooksFile } from '../registry/hookfiles.js';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseYaml } from 'yaml';
import { ConfigMergeError, editConfigJson, jsonObject, parseConfigJson } from './json-config.js';
import {
  checkTopLevelKeys,
  ENV_PREFIX,
  LostConfigKeys,
  MCP_FIELDS,
  mcpServerEntrySchema,
  ownedMcpFields,
  validateMcpJson,
  type OwnedFields,
} from './mcp-file-schema.js';

export const EXCLUDE_BEGIN = '# >>> agent-control-center';
export const EXCLUDE_END = '# <<< agent-control-center';

export interface OutputFile {
  path: string;
  scope: 'workspace' | 'user';
  content: string;
  targetId: string;
  format?: 'text' | 'json-merge' | 'toml-region' | 'yaml-region' | 'hooks-merge';
  mergeKey?: string;
  /** For `yaml-region`: label of the `# >>> label` markers. Defaults to `agent-control-center` (the MCP region). */
  regionLabel?: string;
  /** For `hooks-merge`: how to append ACC hook entries without touching the user's. */
  hooksFormat?: HooksFormat;
  /**
   * The file is a pointer. `linkTo` is the source it points at: a path inside the repo (`.acc/rules/x.md`) or, with
   * `linkAbsolute`, an absolute path on this machine. `content` stays the source content so hash and drift keep working.
   */
  linkTo?: string;
  linkKind?: 'file' | 'dir';
  linkAbsolute?: boolean;
  /**
   * `marker`: ACC may replace or delete this file only when it can prove it wrote it (a stored hash that still matches,
   * and the managed marker in the file). A file ACC did not write is never overwritten.
   */
  ownership?: 'marker';
}

export interface ManagedRecord {
  targetId: string;
  path: string;
  scope: 'workspace' | 'user';
  hash: string;
  status: 'managed' | 'drift' | 'missing' | 'tracked-skipped';
}

export function updateExcludeBlock(existing: string, paths: string[]): string {
  const unique = [...new Set(paths)].sort();
  const block = [EXCLUDE_BEGIN, ...unique, EXCLUDE_END].join('\n');
  const base = replaceBetween(existing, EXCLUDE_BEGIN, EXCLUDE_END, '', { firstOnly: true, eatNewline: true }).trimEnd();
  return `${base}${base ? '\n\n' : ''}${block}\n`;
}

export function classifyDisk(expectedHash: string, actual: string | null): ManagedRecord['status'] {
  if (actual === null) return 'missing';
  return contentHash(actual) === expectedHash ? 'managed' : 'drift';
}

export function hashOutput(file: OutputFile): string {
  return contentHash(file.content);
}

function mergeMcpEntry(current: unknown, patch: Record<string, unknown>, owned: string[]): Record<string, unknown> {
  const entry = { ...jsonObject(current) };
  const env = { ...jsonObject(entry.env) };
  const envPatch = jsonObject(patch.env) ?? {};
  if (patch.env !== undefined && !jsonObject(patch.env)) throw new ConfigMergeError('expected an MCP environment object');
  const keepEnv = Object.hasOwn(patch, 'env') && patch.env === undefined;
  for (const field of owned) {
    if (field.startsWith(ENV_PREFIX)) {
      const key = field.slice(ENV_PREFIX.length);
      if (!keepEnv && !Object.hasOwn(envPatch, key)) delete env[key];
    } else if (MCP_FIELDS.has(field) && !Object.hasOwn(patch, field)) {
      delete entry[field];
    }
  }
  for (const [field, value] of Object.entries(patch)) {
    if (MCP_FIELDS.has(field) && value !== undefined) entry[field] = value;
  }
  for (const [key, value] of Object.entries(envPatch)) {
    if (value !== undefined) Object.defineProperty(env, key, { value, enumerable: true, configurable: true, writable: true });
  }
  if (Object.keys(env).length > 0) entry.env = env;
  else if (Object.keys(jsonObject(entry.env) ?? {}).length > 0) delete entry.env;
  return entry;
}

/** Merge a JSON object under one key, preserving other entries and the user's fields inside MCP servers. */
export function mergeJsonRecords(existing: string, key: string, patch: Record<string, unknown>, owned: OwnedFields = {}): string {
  const before = existing === '' ? {} : jsonObject(parseConfigJson(existing));
  if (!before) throw new ConfigMergeError('expected a JSON object');
  const current = jsonObject(before[key]);
  if (!current && Object.hasOwn(before, key)) throw new ConfigMergeError(`expected a JSON object at ${key}`);
  const mcp = key === 'mcpServers';
  const entries = Object.entries(patch).filter(([, value]) => value !== undefined);
  const merged = Object.fromEntries(
    entries.map(([name, value]) => {
      if (!mcp) return [name, value];
      const fields = jsonObject(value);
      if (!fields) throw new ConfigMergeError(`expected an MCP server object at ${name}`);
      return [name, mergeMcpEntry(current?.[name], fields, Object.hasOwn(owned, name) ? (owned[name] ?? []) : [])];
    })
  );
  let next = existing || '{}\n';
  if (!current) next = editConfigJson(next, [key], merged);
  else {
    for (const [name, value] of Object.entries(merged)) {
      if (JSON.stringify(current[name]) !== JSON.stringify(value)) next = editConfigJson(next, [key, name], value);
    }
  }
  const after = parseConfigJson(next);
  const actual = jsonObject(jsonObject(after)?.[key]);
  for (const [name, value] of Object.entries(merged)) {
    if (JSON.stringify(actual?.[name]) !== JSON.stringify(value)) throw new ConfigMergeError(`could not safely edit ${key}.${name}`);
  }
  if (mcp) {
    const written = ownedMcpFields(patch);
    const allowed = Object.fromEntries(
      Object.keys(merged).map((name) => [name, [...(Object.hasOwn(owned, name) ? (owned[name] ?? []) : []), ...(written[name] ?? [])]])
    );
    validateMcpJson(after, before, allowed);
  } else checkTopLevelKeys(after, before);
  return next;
}

export function mergeMarkedRegion(existing: string, begin: string, end: string, inner: string): string {
  const block = `${begin}\n${inner.trim()}\n${end}\n`;
  if (hasBetween(existing, begin, end)) return replaceBetween(existing, begin, end, block, { firstOnly: true, eatNewline: true });
  const base = existing.trimEnd();
  return `${base}${base ? '\n\n' : ''}${block}`;
}

/** Thrown by `mergeYamlRegion` when the YAML file is shaped in a way ACC will not edit. The file is left alone. */
export class YamlRegionConflict extends Error {}

/** Marker label of the MCP region. The Hermes hooks region has its own label, so both can live in one `config.yaml`. */
export const YAML_REGION_LABEL = 'agent-control-center';
const markers = (label: string): { begin: string; end: string } => ({ begin: `# >>> ${label}`, end: `# <<< ${label}` });
const escapeRe = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Put `inner` (YAML lines of the entries, written as if `key:` were at the top) in a marked region under the top-level
 * mapping `key:` of a YAML file, without parsing or rewriting the rest, so comments and the user's own entries stay as they
 * are. An existing region is replaced in place; a missing `key:` is appended; `key: {}` / `null` / `~` with no entries is
 * filled. Anything else (an inline mapping with entries, a flow sequence, an entry with the same name written by hand, an
 * unclosed region) throws `YamlRegionConflict`: ACC does not guess.
 */
export function mergeYamlRegion(
  existing: string,
  key: string,
  inner: string,
  entryName: string | string[] = 'agent-control-center',
  label: string = YAML_REGION_LABEL
): string {
  const { begin: YAML_BEGIN, end: YAML_END } = markers(label);
  const entryNames = Array.isArray(entryName) ? entryName : [entryName];
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const source = [...existing.matchAll(/[^\n]*(?:\n|$)/g)].filter((line) => line[0].length > 0);
  const lines = source.map(([line]) => line.replace(/\r?\n$/, ''));
  const escaped = escapeRe(key);
  const header = new RegExp(`^${escaped}:[ \\t]*(?:#.*)?$`);
  const empty = new RegExp(`^${escaped}:[ \\t]*(?:\\{\\}|null|~)([ \\t]*#.*)?[ \\t]*$`);
  const anyKey = new RegExp(`^${escaped}:`);
  const body = inner.trim().split('\n');
  const render = (indent: string): string[] => [`${indent}${YAML_BEGIN}`, ...body.map((line) => (line ? `${indent}${line}` : line)), `${indent}${YAML_END}`];
  const insertAt = (index: number, block: string[]): string => {
    const offset = source[index]?.index ?? existing.length;
    const prefix = existing.slice(0, offset);
    const separator = prefix && !prefix.endsWith('\n') ? eol : '';
    return `${prefix}${separator}${block.join(eol)}${eol}${existing.slice(offset)}`;
  };

  const begin = lines.findIndex((line) => line.trim() === YAML_BEGIN);
  if (begin >= 0) {
    const end = lines.findIndex((line, index) => index > begin && line.trim() === YAML_END);
    if (end < 0) throw new YamlRegionConflict(`The ACC region in the YAML file is not closed (${YAML_END} is missing)`);
    const indent = /^[ ]*/.exec(lines[begin]!)![0];
    const from = source[begin]!.index;
    const through = source[end]!.index + lines[end]!.length;
    return `${existing.slice(0, from)}${render(indent).join(eol)}${existing.slice(through)}`;
  }

  const top = lines.findIndex((line) => anyKey.test(line));
  if (top < 0) {
    return insertAt(lines.length, [...(existing ? [''] : []), `${key}:`, ...render('  ')]);
  }
  const end = (() => {
    let last = top;
    for (let index = top + 1; index < lines.length; index += 1) {
      const line = lines[index]!;
      if (line.trim() === '' || /^\s*#/.test(line)) continue;
      if (/^\s/.test(line)) last = index;
      else break;
    }
    return last;
  })();
  const entries = lines.slice(top + 1, end + 1).filter((line) => line.trim() !== '' && !/^\s*#/.test(line));
  const emptyHeader = empty.exec(lines[top]!);
  if (emptyHeader && entries.length === 0) {
    const offset = source[top]!.index;
    const inserted = insertAt(top + 1, render('  '));
    return `${inserted.slice(0, offset)}${key}:${emptyHeader[1] ?? ''}${inserted.slice(offset + lines[top]!.length)}`;
  }
  if (!header.test(lines[top]!)) throw new YamlRegionConflict(`\`${key}:\` in the YAML file is not a block mapping`);
  for (const name of entryNames) {
    const own = new RegExp(`^\\s+["']?${escapeRe(name)}["']?\\s*:`);
    if (entries.some((line) => own.test(line))) throw new YamlRegionConflict(`\`${key}:\` already has an \`${name}\` entry that ACC did not write`);
  }
  const indent = /^[ ]+/.exec(entries[0] ?? '')?.[0] ?? '  ';
  return insertAt(top + 1, render(indent));
}

/** Top-level keys of the entries ACC writes into a YAML region: a hand-written entry with one of these names is a conflict. */
export function yamlEntryNames(inner: string): string[] {
  return [...inner.matchAll(/^([A-Za-z0-9_.-]+):/gm)].map((match) => match[1]!);
}

/**
 * Take the marked region (written by `mergeYamlRegion` under `label`) out of a YAML file again. With `dropEmptyKey`, the
 * `key:` line goes too when ACC added it (nothing else is left under it), together with the blank line ACC put before it.
 * Returns null when the file has no such region.
 */
export function removeYamlRegion(existing: string, key: string, label: string, dropEmptyKey = false): string | null {
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const lines = existing.replace(/\r?\n$/, '').split(/\r?\n/);
  const { begin: YAML_BEGIN, end: YAML_END } = markers(label);
  const begin = lines.findIndex((line) => line.trim() === YAML_BEGIN);
  if (begin < 0) return null;
  const end = lines.findIndex((line, index) => index > begin && line.trim() === YAML_END);
  if (end < 0) return null;
  lines.splice(begin, end - begin + 1);
  if (dropEmptyKey) {
    const top = lines.findIndex((line) => new RegExp(`^${escapeRe(key)}:[ \\t]*(?:#.*)?$`).test(line));
    if (top >= 0) {
      const after = lines.slice(top + 1).findIndex((line) => line.trim() !== '' && !/^\s*#/.test(line) && !/^\s/.test(line));
      const body = after < 0 ? lines.slice(top + 1) : lines.slice(top + 1, top + 1 + after);
      if (body.every((line) => line.trim() === '' || /^\s*#/.test(line)) && !body.some((line) => /^\s*#/.test(line))) {
        const from = top > 0 && lines[top - 1]!.trim() === '' ? top - 1 : top;
        lines.splice(from, 1 + (top - from));
      }
    }
  }
  const text = lines.join(eol);
  return text === '' ? '' : `${text}${eol}`;
}

function validateMcpEntries(entries: Record<string, unknown>): void {
  for (const [name, entry] of Object.entries(entries)) {
    if (!mcpServerEntrySchema.safeParse(entry).success) throw new ConfigMergeError(`invalid MCP entry at ${name}`);
  }
}

/** Validate the small TOML subset emitted by the Codex adapter. Outside the markers the file is opaque. */
function validateMcpToml(body: string): void {
  const entries = new Map<string, Record<string, unknown>>();
  let current: Record<string, unknown> | undefined;
  for (const line of body.trim().split(/\r?\n/)) {
    if (!line) continue;
    const header = /^\[mcp_servers\.([\w.-]+)\]$/.exec(line)?.[1];
    if (header) {
      if (header.endsWith('.env') && entries.has(header.slice(0, -4))) {
        const entry = entries.get(header.slice(0, -4))!;
        current = Object.create(null) as Record<string, unknown>;
        entry.env = current;
      } else {
        current = Object.create(null) as Record<string, unknown>;
        entries.set(header, current);
      }
      continue;
    }
    const pair = /^([\w-]+) = (.+)$/.exec(line);
    if (!current || !pair || Object.hasOwn(current, pair[1]!)) throw new ConfigMergeError('invalid MCP TOML region');
    try {
      current[pair[1]!] = JSON.parse(pair[2]!);
    } catch {
      throw new ConfigMergeError('invalid MCP TOML region');
    }
  }
  validateMcpEntries(Object.fromEntries(entries));
}

function materializeMcpToml(existing: string, body: string): string {
  validateMcpToml(body);
  const begin = /^# >>> agent-control-center\r?$/gm;
  const end = /^# <<< agent-control-center\r?$/gm;
  const starts = [...existing.matchAll(begin)];
  const ends = [...existing.matchAll(end)];
  const start = starts[0]?.index;
  const stop = ends[0]?.index;
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const block = [EXCLUDE_BEGIN, body.trim().replace(/\r?\n/g, eol), EXCLUDE_END].join(eol);
  if (starts.length === 0 && ends.length === 0) {
    const separator = !existing || existing.endsWith(eol + eol) ? '' : existing.endsWith(eol) ? eol : eol + eol;
    return `${existing}${separator}${block}${eol}`;
  }
  if (starts.length !== 1 || ends.length !== 1 || start === undefined || stop === undefined || stop <= start)
    throw new ConfigMergeError('the ACC region in the TOML file has mismatched markers');
  return `${existing.slice(0, start)}${block}${existing.slice(stop + EXCLUDE_END.length)}`;
}

function validateYamlRegion(existing: string, next: string, key: string, label: string, names: string[]): void {
  const parseMapping = (text: string): Record<string, unknown> => {
    try {
      const parsed = parseYaml(text) as unknown;
      if (parsed == null) return {};
      const mapping = jsonObject(parsed);
      if (mapping) return mapping;
    } catch (error) {
      throw new YamlRegionConflict(error instanceof Error ? error.message : 'not valid YAML');
    }
    throw new YamlRegionConflict('expected a YAML mapping');
  };
  const before = parseMapping(existing);
  const after = parseMapping(next);
  const beforeEntries = jsonObject(before[key]) ?? {};
  const afterEntries = jsonObject(after[key]) ?? {};
  const outsideBefore = removeYamlRegion(existing, key, label);
  const outsideAfter = removeYamlRegion(next, key, label);
  // Replacing an existing region must preserve its surrounding text.
  if (outsideBefore !== null && outsideBefore !== outsideAfter) throw new LostConfigKeys('would change text outside the ACC YAML region');
  const outsideEntries = outsideBefore === null ? beforeEntries : (jsonObject(parseMapping(outsideBefore)[key]) ?? {});
  checkTopLevelKeys(after, before);
  for (const [name, value] of Object.entries(before)) {
    if (name !== key && !isDeepStrictEqual(value, after[name])) throw new LostConfigKeys(`would change YAML key ${name}`);
  }
  for (const [name, value] of Object.entries(outsideEntries)) {
    if (!isDeepStrictEqual(value, afterEntries[name])) throw new LostConfigKeys(`would change ${key} entry ${name}`);
  }
  if (key === 'mcp_servers') validateMcpEntries(Object.fromEntries(names.map((name) => [name, afterEntries[name]])));
}

export function materialize(existing: string, file: OutputFile, owned?: OwnedFields): string {
  if (file.format === 'hooks-merge' && file.hooksFormat) {
    const content = mergeHooksFile(existing, file.hooksFormat, JSON.parse(file.content) as Record<string, unknown>);
    checkTopLevelKeys(JSON.parse(content), existing.trim() ? JSON.parse(existing) : undefined);
    return content;
  }
  if (file.format === 'json-merge' && file.mergeKey) {
    return mergeJsonRecords(existing, file.mergeKey, JSON.parse(file.content) as Record<string, unknown>, owned);
  }
  if (file.format === 'yaml-region' && file.mergeKey) {
    const names = yamlEntryNames(file.content);
    const next = mergeYamlRegion(existing, file.mergeKey, file.content, names, file.regionLabel);
    validateYamlRegion(existing, next, file.mergeKey, file.regionLabel ?? YAML_REGION_LABEL, names);
    return next;
  }
  if (file.format === 'toml-region') return materializeMcpToml(existing, file.content);
  return file.content;
}
