import type { OutputFile } from '@acc/core';

/** Targets ACC writes files for. A row for any other target id is not ours to judge. */
const KNOWN_TARGETS = new Set(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex']);

/**
 * Files that mix ACC's part with the owner's: MCP and hook configs, Claude settings, the Codex TOML and the AGENTS.md
 * region. A hash match proves nothing there (the owner's servers were merged into what ACC first wrote), so they are
 * never deleted because a target was switched off.
 */
export const MERGED_FILE = /(^|\/)(\.?mcp\.json|hooks\.json|settings(\.local)?\.json|config\.toml|AGENTS\.md)$/;

/**
 * Managed files of a target that is switched off now, and not part of this render. The caller removes the ones whose
 * content still matches the hash ACC stored; edited files stay.
 */
export function staleTargetFiles(
  rows: { path: string; targetId: string; status: string; scope: string }[],
  enabledIds: string[],
  keep: Set<string>
): OutputFile[] {
  return rows
    .filter((row) => row.scope === 'workspace' && row.status === 'managed' && KNOWN_TARGETS.has(row.targetId) && !enabledIds.includes(row.targetId))
    .filter((row) => !keep.has(row.path) && !MERGED_FILE.test(row.path))
    .map((row) => ({ path: row.path, scope: 'workspace' as const, targetId: row.targetId, content: '' }));
}
