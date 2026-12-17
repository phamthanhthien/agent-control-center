import { contentHash } from './hash.js';
import { hasBetween, replaceBetween } from '../text/linear.js';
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
  const lines = existing === '' ? [] : existing.replace(/\r?\n$/, '').split(/\r?\n/);
  const escaped = escapeRe(key);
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
  for (const name of entryNames) {
    const own = new RegExp(`^\\s+["']?${escapeRe(name)}["']?\\s*:`);
    if (entries.some((line) => own.test(line))) throw new YamlRegionConflict(`\`${key}:\` already has an \`${name}\` entry that ACC did not write`);
  }
  const indent = /^[ ]+/.exec(entries[0] ?? '')?.[0] ?? '  ';
  lines.splice(top + 1, 0, ...render(indent));
  return `${lines.join(eol)}${eol}`;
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

export function materialize(existing: string, file: OutputFile): string {
  if (file.format === 'hooks-merge' && file.hooksFormat) {
    return mergeHooksFile(existing, file.hooksFormat, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'json-merge' && file.mergeKey) {
    return mergeJsonRecords(existing, file.mergeKey, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'yaml-region' && file.mergeKey)
    return mergeYamlRegion(existing, file.mergeKey, file.content, yamlEntryNames(file.content), file.regionLabel);
  if (file.format === 'toml-region') {
    return mergeMarkedRegion(existing, '# >>> agent-control-center', '# <<< agent-control-center', file.content);
  }
  return file.content;
}
