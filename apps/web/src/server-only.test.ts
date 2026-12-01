import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname);

function serverDirs(): string[] {
  const features = readdirSync(path.join(src, 'features'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(src, 'features', entry.name, 'server'));
  return [...features, path.join(src, 'lib', 'server')];
}

function modulesIn(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
    found.push(path.join(entry.parentPath, entry.name));
  }
  return found;
}

describe('server-only guard', () => {
  const files = serverDirs().flatMap((dir) => {
    try {
      return modulesIn(dir);
    } catch {
      return [];
    }
  });

  it('finds the server modules', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("puts `import 'server-only'` first in every server module that is not a 'use server' file", () => {
    const missing = files
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        if (/^(['"])use server\1/.test(text)) return false;
        return !text.startsWith("import 'server-only';\n");
      })
      .map((file) => path.relative(src, file));
    expect(missing).toEqual([]);
  });

  it("keeps `import 'server-only'` out of 'use server' files, which client components import", () => {
    const wrong = files
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return /^(['"])use server\1/.test(text) && text.includes("'server-only'");
      })
      .map((file) => path.relative(src, file));
    expect(wrong).toEqual([]);
  });
});
