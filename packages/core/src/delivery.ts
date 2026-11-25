import { contentHash } from './hash.js';

export const EXCLUDE_BEGIN = '# >>> agent-control-center';
export const EXCLUDE_END = '# <<< agent-control-center';

export interface OutputFile {
  path: string;
  scope: 'workspace' | 'user';
  content: string;
  targetId: string;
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
