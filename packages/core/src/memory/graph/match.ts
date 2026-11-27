import path from 'node:path';
import type { RepoGraph } from './types.js';

function normalizeSeparators(value: string): string {
  return value.replace(/\\/g, '/');
}

function tokenize(text: string): string[] {
  const normalized = normalizeSeparators(text);
  const parts = normalized.split(/[^A-Za-z0-9_@./+-]+/).filter(Boolean);
  return parts;
}

/**
 * Find package / module / lib / file entity ids mentioned in a memory sentence.
 * Matching: exact, case-insensitive, and path-suffix (POSIX or Windows separators).
 * No LLM.
 */
export function matchEntities(text: string, graph: RepoGraph): string[] {
  const tokens = tokenize(text);
  const lowerText = normalizeSeparators(text).toLowerCase();
  const hits = new Set<string>();

  for (const entity of graph.entities) {
    if (entity.kind === 'repo') continue;

    const name = entity.name;
    const nameLower = name.toLowerCase();
    const metaPath = typeof entity.meta?.path === 'string' ? normalizeSeparators(entity.meta.path) : null;
    const candidates = [name, metaPath].filter((v): v is string => Boolean(v));

    let matched = false;
    for (const candidate of candidates) {
      const candLower = candidate.toLowerCase();
      if (tokens.some((t) => t === candidate || t.toLowerCase() === candLower)) {
        matched = true;
        break;
      }
      // Path suffix: "features/Checkout.tsx" or "packages/app/src/features"
      if (candLower.includes('/') || candidate.includes('@')) {
        if (lowerText.includes(candLower)) {
          matched = true;
          break;
        }
      }
      // Bare module / package name as a word
      if (new RegExp(`(?:^|[^A-Za-z0-9_@])${escapeRegExp(candLower)}(?:[^A-Za-z0-9_@]|$)`).test(lowerText)) {
        matched = true;
        break;
      }
    }

    // Windows path mention containing the module folder name as a path segment
    if (!matched && entity.kind === 'module') {
      const seg = `/${nameLower}/`;
      const alt = `/${nameLower}`;
      if (lowerText.includes(seg) || lowerText.endsWith(alt) || lowerText.includes(`\\${nameLower}\\`.replace(/\\/g, '/'))) {
        matched = true;
      }
      // path.win32 style already normalized above; also check basename of meta path
      if (metaPath && lowerText.includes(path.posix.basename(metaPath).toLowerCase()) && lowerText.includes(nameLower)) {
        matched = true;
      }
    }

    if (matched) hits.add(entity.id);
  }

  return [...hits].sort();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
