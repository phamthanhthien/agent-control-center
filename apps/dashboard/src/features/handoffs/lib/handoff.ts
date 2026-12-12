import type { ThreadRow } from '@acc/server-client/browser';
import { DASH } from '../../../lib/glyphs';

export type HandoffStatus = ThreadRow['status'];

const TOOLS: Record<string, string> = { kiro: 'Kiro', cursor: 'Cursor', 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes Agent' };

/** "Kiro CLI", "Cursor IDE" or just the tool name; a dash when no tool wrote the thread. */
export function toolName(tool: string | null, surface: string | null): string {
  const name = tool ? (TOOLS[tool] ?? tool) : DASH;
  return surface === 'cli' ? `${name} CLI` : surface === 'ide' ? `${name} IDE` : name;
}

/** Threads that are still going (running, cut off, turn done) and the ended ones, each newest first as the server sent them. */
export function splitThreads(threads: ThreadRow[]): { open: ThreadRow[]; ended: ThreadRow[] } {
  return { open: threads.filter((row) => row.status !== 'ended'), ended: threads.filter((row) => row.status === 'ended') };
}
