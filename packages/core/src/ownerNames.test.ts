import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Guard: ACC is a personal tool and its tracked files (code, copy, tests, registry, docs) must not name the owner's
// employer, work repos or machines. The words are split so this file does not match its own pattern.
const FORBIDDEN = new RegExp(['vn' + 'm-', 'vina' + 'milk', 'thien-' + 'mac'].join('|'), 'i');
const root = path.resolve(import.meta.dirname, '..', '..', '..');

function trackedFiles(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

describe('owner names', () => {
  it('no tracked file outside .agents/ names the owner employer, work repos or machines', () => {
    const files = trackedFiles();
    if (!files) return; // Not a git checkout (a source tarball): nothing to check.
    const hits: string[] = [];
    for (const file of files) {
      if (file.startsWith('.agents/')) continue;
      const full = path.join(root, file);
      if (!existsSync(full)) continue;
      const buffer = readFileSync(full);
      if (buffer.includes(0)) continue; // binary
      buffer
        .toString('utf8')
        .split('\n')
        .forEach((line, index) => {
          if (FORBIDDEN.test(line)) hits.push(`${file}:${index + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
