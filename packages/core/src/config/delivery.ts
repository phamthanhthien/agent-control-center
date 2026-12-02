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
  format?: 'text' | 'json-merge' | 'toml-region' | 'hooks-merge';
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

export function materialize(existing: string, file: OutputFile): string {
  if (file.format === 'hooks-merge' && file.hooksFormat) {
    return mergeHooksFile(existing, file.hooksFormat, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'json-merge' && file.mergeKey) {
    return mergeJsonRecords(existing, file.mergeKey, JSON.parse(file.content) as Record<string, unknown>);
  }
  if (file.format === 'toml-region') {
    return mergeMarkedRegion(existing, '# >>> agent-control-center', '# <<< agent-control-center', file.content);
  }
  return file.content;
}
