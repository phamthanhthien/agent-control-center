import { createHash } from 'node:crypto';

/** CRLF and CR become LF before hashing so autocrlf cannot fake drift. */
export function normalizeNewlines(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function contentHash(value: string): string {
  return createHash('sha256').update(normalizeNewlines(value), 'utf8').digest('hex');
}
