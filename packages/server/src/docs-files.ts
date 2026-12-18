import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DocFile {
  slug: string;
  locale: 'vi' | 'en';
  /** The markdown source, front matter included. */
  raw: string;
}

/**
 * The start folder of the module itself. In an installed package the bundle lives in `<package>/dist`, so walking up
 * from here finds the `<package>/docs/features` copy made by `packages/acc/scripts/build.mjs`; in a clone it finds the
 * repository `docs/features`.
 */
export function moduleStartDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

/** The `docs/features` folder, found from each start folder upwards (apps/web did this from its working directory). */
export function findDocsDir(starts: readonly string[]): string | null {
  for (const start of starts) {
    let dir = path.resolve(start);
    for (let depth = 0; depth < 6; depth += 1) {
      const candidate = path.join(dir, 'docs', 'features');
      if (existsSync(candidate)) return candidate;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return null;
}

/**
 * Every markdown file of both languages. The files in `vi/` are the canonical list; `en/` only holds the pages that
 * are translated. A missing folder is an empty list.
 */
export function readDocFiles(dir: string | null): DocFile[] {
  if (!dir || !existsSync(path.join(dir, 'vi'))) return [];
  const files: DocFile[] = [];
  for (const locale of ['vi', 'en'] as const) {
    const folder = path.join(dir, locale);
    if (!existsSync(folder)) continue;
    for (const file of readdirSync(folder).sort()) {
      if (file.endsWith('.md')) files.push({ slug: file.slice(0, -3), locale, raw: readFileSync(path.join(folder, file), 'utf8') });
    }
  }
  return files;
}
