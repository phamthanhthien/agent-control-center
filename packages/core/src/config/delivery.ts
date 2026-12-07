import { contentHash } from './hash.js';
import type { HooksFormat } from '../registry/events.js';
import { mergeHooksFile } from '../registry/hookfiles.js';

export const EXCLUDE_BEGIN = '# >>> agent-control-center';
export const EXCLUDE_END = '# <<< agent-control-center';

export interface OutputFile {
  path: string;
  scope: 'workspace' | 'user';
  content: string;
  targetId: string;
  format?: 'text' | 'json-merge' | 'toml-region' | 'yaml-region' | 'hooks-merge';
  mergeKey?: string;
  /** For `hooks-merge`: how to append ACC hook entries without touching the user's. */
  hooksFormat?: HooksFormat;
  /**
   * The file is a pointer. `linkTo` is the source it points at: a path inside the repo (`.acc/rules/x.md`) or, with
   * `linkAbsolute`, an absolute path on this machine. `content` stays the source content so hash and drift keep working.
   */
  linkTo?: string;
  linkKind?: 'file' | 'dir';
  linkAbsolute?: boolean;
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
  const pattern = new RegExp(`${EXCLUDE_BEGIN}[\\s\\S]*?${EXCLUDE_END}\\n?`, 'm');
  const base = existing.replace(pattern, '').replace(/\s*$/, '');
  return `${base}${base ? '\n\n' : ''}${block}\n`;
}

export function classifyDisk(expectedHash: string, actual: string | null): ManagedRecord['status'] {
  if (actual === null) return 'missing';
  return contentHash(actual) === expectedHash ? 'managed' : 'drift';
}

export function hashOutput(file: OutputFile): string {
  return contentHash(file.content);
}

/** Merge a JSON object under one key. Keys not in `patch` are left untouched. */
export function mergeJsonRecords(existing: string, key: string, patch: Record<string, unknown>): string {
  const parsed = existing.trim() ? (JSON.parse(existing) as Record<string, unknown>) : {};
  const current = parsed[key];
  const base = current && typeof current === 'object' && !Array.isArray(current) ? (current as Record<string, unknown>) : {};
  parsed[key] = { ...base, ...patch };
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export function mergeMarkedRegion(existing: string, begin: string, end: string, inner: string): string {
  const block = `${begin}\n${inner.trim()}\n${end}\n`;
  const pattern = new RegExp(`${begin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${end.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n?`, 'm');
  if (pattern.test(existing)) return existing.replace(pattern, block);
  const base = existing.replace(/\s*$/, '');
  return `${base}${base ? '\n\n' : ''}${block}`;
}

/** Thrown by `mergeYamlRegion` when the YAML file is shaped in a way ACC will not edit. The file is left alone. */
export class YamlRegionConflict extends Error {}

const YAML_BEGIN = '# >>> agent-control-center';
const YAML_END = '# <<< agent-control-center';

/**
 * Put `inner` (YAML lines of the entries, written as if `key:` were at the top) in a marked region under the top-level
 * mapping `key:` of a YAML file, without parsing or rewriting the rest, so comments and the user's own entries stay as they
 * are. An existing region is replaced in place; a missing `key:` is appended; `key: {}` / `null` / `~` with no entries is
 * filled. Anything else (an inline mapping with entries, a flow sequence, an entry with the same name written by hand, an
 * unclosed region) throws `YamlRegionConflict`: ACC does not guess.
 */
export function mergeYamlRegion(existing: string, key: string, inner: string, entryName = 'agent-control-center'): string {
  const eol = existing.includes('\r\n') ? '\r\n' : '\n';
  const lines = existing === '' ? [] : existing.replace(/\r?\n$/, '').split(/\r?\n/);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const header = new RegExp(`^${escaped}:[ \\t]*(?:#.*)?$`);
  const empty = new RegExp(`^${escaped}:[ \\t]*(?:\\{\\}|null|~)[ \\t]*(?:#.*)?$`);
  const anyKey = new RegExp(`^${escaped}:`);
  const body = inner.trim().split('\n');
  const render = (indent: string): string[] => [`${indent}${YAML_BEGIN}`, ...body.map((line) => (line ? `${indent}${line}` : line)), `${indent}${YAML_END}`];

  const begin = lines.findIndex((line) => line.trim() === YAML_BEGIN);
  if (begin >= 0) {
    const end = lines.findIndex((line, index) => index > begin && line.trim() === YAML_END);
    if (end < 0) throw new YamlRegionConflict(`The ACC region in the YAML file is not closed (${YAML_END} is missing)`);
    const indent = /^[ ]*/.exec(lines[begin]!)![0];
    lines.splice(begin, end - begin + 1, ...render(indent));
    return `${lines.join(eol)}${eol}`;
  }

  const top = lines.findIndex((line) => anyKey.test(line));
  if (top < 0) {
    const base = lines.length > 0 ? [...lines, ''] : [];
    return `${[...base, `${key}:`, ...render('  ')].join(eol)}${eol}`;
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
  if (empty.test(lines[top]!) && entries.length === 0) {
    lines.splice(top, 1, `${key}:`, ...render('  '));
    return `${lines.join(eol)}${eol}`;
  }
  if (!header.test(lines[top]!)) throw new YamlRegionConflict(`\`${key}:\` in the YAML file is not a block mapping`);
  const own = new RegExp(`^\\s+${entryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`);
  if (entries.some((line) => own.test(line))) throw new YamlRegionConflict(`\`${key}:\` already has an \`${entryName}\` entry that ACC did not write`);
  const indent = /^[ ]+/.exec(entries[0] ?? '')?.[0] ?? '  ';
  lines.splice(top + 1, 0, ...render(indent));
  return `${lines.join(eol)}${eol}`;
}

export function materialize(existing: string, file: OutputFile): string {
  if (file.format === 'hooks-merge' && file.hooksFormat) {
    return mergeHooksFile(existing, file.hooksFormat, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'json-merge' && file.mergeKey) {
    return mergeJsonRecords(existing, file.mergeKey, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'yaml-region' && file.mergeKey) return mergeYamlRegion(existing, file.mergeKey, file.content);
  if (file.format === 'toml-region') {
    return mergeMarkedRegion(existing, '# >>> agent-control-center', '# <<< agent-control-center', file.content);
  }
  return file.content;
}
