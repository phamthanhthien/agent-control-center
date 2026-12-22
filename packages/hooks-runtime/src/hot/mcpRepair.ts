import { appendFileSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { safeWriteFile, type SafeWriteOptions } from './writeSafe.js';

/**
 * Session-start self-repair of the ACC entry in the user-level MCP files (docs: acc-mcp-command).
 *
 * `acc init` and `acc sync --user` write `{ command: <node>, args: [<acc.js>, 'mcp', 'serve'] }` there, plus
 * `<ACC_HOME>/bin/acc-cli.json` with the same two paths. When node or the package moves (nvm upgrade, reinstall), the entry
 * points at a path that no longer exists and the agent has no ACC tools. This module rewrites only that entry, only in files
 * under the home folder, with a few `stat` calls on the happy path. It never throws.
 */

const MCP_REPAIR_KEY = 'agent-control-center';
/** A user-level file bigger than this is left alone: the hook has 300 ms. */
const MCP_REPAIR_MAX_BYTES = 8 * 1024 * 1024;
const MCP_TOML_BEGIN = '# >>> agent-control-center';
const MCP_TOML_END = '# <<< agent-control-center';

export interface McpRepairOptions {
  home?: string;
  accHome: string;
  /** Node binary running the hook, used when the recorded node is gone. */
  execPath?: string;
}

interface McpCliPointer {
  node: string;
  bin: string;
}

function mcpIsFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function mcpReadPointer(accHome: string): McpCliPointer | null {
  try {
    const raw = JSON.parse(readFileSync(path.join(accHome, 'bin', 'acc-cli.json'), 'utf8')) as { node?: unknown; bin?: unknown };
    return typeof raw.node === 'string' && typeof raw.bin === 'string' && raw.node && raw.bin ? { node: raw.node, bin: raw.bin } : null;
  } catch {
    return null;
  }
}

function mcpReadSmall(file: string): string | null {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > MCP_REPAIR_MAX_BYTES) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Replace a user-level file through the safe write: mode and symlink kept, temp file removed on failure. */
function mcpWrite(file: string, content: string, options: SafeWriteOptions): boolean {
  const result = safeWriteFile(file, content, options);
  if (result.status === 'refused') throw new Error(`not written: ${result.detail}`);
  return result.status === 'written';
}

function mcpIsServe(args: unknown): args is string[] {
  return Array.isArray(args) && args.every((arg) => typeof arg === 'string') && args.includes('mcp') && args.includes('serve');
}

/** The new JSON text, or null when the entry is missing, not an absolute ACC `mcp serve` entry, or already correct. */
function mcpRepairJson(text: string, node: string, bin: string): string | null {
  if (!text.includes(MCP_REPAIR_KEY)) return null;
  const parsed = JSON.parse(text) as { mcpServers?: Record<string, { command?: unknown; args?: unknown }> };
  const entry = parsed.mcpServers?.[MCP_REPAIR_KEY];
  // A bare `acc` is somebody's choice (or a committed config) and an entry without `mcp serve` is not ours: leave both.
  if (!entry || typeof entry.command !== 'string' || !path.isAbsolute(entry.command) || !mcpIsServe(entry.args)) return null;
  if (entry.command === node && entry.args[0] === bin) return null;
  entry.command = node;
  entry.args = [bin, ...entry.args.slice(1)];
  const indent = /^[\t ]+(?="|[}\]])/m.exec(text)?.[0] ?? '  ';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const finalNewline = text.endsWith('\n') ? eol : '';
  return JSON.stringify(parsed, null, indent).replace(/\n/g, eol) + finalNewline;
}

/** Same for the marked region `acc init` writes into `~/.codex/config.toml`. Lines outside the region are never read. */
function mcpRepairToml(text: string, node: string, bin: string): string | null {
  const begin = text.indexOf(MCP_TOML_BEGIN);
  const end = text.indexOf(MCP_TOML_END);
  if (begin < 0 || end < begin) return null;
  const region = text.slice(begin, end);
  const table = /^\[mcp_servers\.agent-control-center\]\r?\n((?:(?!\[)[^\r\n]+\r?\n)*)/m.exec(region);
  if (!table?.[1]) return null;
  const command = /^command = (".*")\r?$/m.exec(table[1]);
  const args = /^args = (\[.*\])\r?$/m.exec(table[1]);
  if (!command?.[1] || !args?.[1]) return null;
  const currentCommand = JSON.parse(command[1]) as string;
  const currentArgs = JSON.parse(args[1]) as unknown;
  if (!path.isAbsolute(currentCommand) || !mcpIsServe(currentArgs)) return null;
  if (currentCommand === node && currentArgs[0] === bin) return null;
  const fixed = table[0]
    .replace(/^command = ".*"(?=\r?$)/m, () => `command = ${JSON.stringify(node)}`)
    .replace(/^args = \[.*\](?=\r?$)/m, () => `args = ${JSON.stringify([bin, ...currentArgs.slice(1)])}`);
  const start = begin + table.index;
  return `${text.slice(0, start)}${fixed}${text.slice(start + table[0].length)}`;
}

/** User-level MCP files, relative to the home folder. */
export const MCP_USER_FILES = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.claude.json', '.codex/config.toml'];

/** Fix the ACC entry in every user-level MCP file that points at a missing or different install. Returns the files it rewrote. */
export function repairUserMcp(options: McpRepairOptions): string[] {
  const pointer = mcpReadPointer(options.accHome);
  if (!pointer || !mcpIsFile(pointer.bin)) return [];
  const execPath = options.execPath ?? process.execPath;
  const node = mcpIsFile(pointer.node) ? pointer.node : mcpIsFile(execPath) ? execPath : null;
  if (!node) return [];
  const home = options.home ?? homedir();
  const fixed: string[] = [];
  for (const relative of MCP_USER_FILES) {
    const file = path.join(home, ...relative.split('/'));
    const text = mcpReadSmall(file);
    if (text === null) continue;
    try {
      const next = relative.endsWith('.toml') ? mcpRepairToml(text, node, pointer.bin) : mcpRepairJson(text, node, pointer.bin);
      if (next === null) continue;
      const written = mcpWrite(file, next, {
        format: relative.endsWith('.toml') ? 'text' : 'json',
        expected: text,
        linkRoots: [home],
        backup: { accHome: options.accHome, by: 'hook repair', reason: 'user-mcp' },
      });
      if (written) fixed.push(relative);
    } catch (error) {
      mcpRepairLog(options.accHome, `${relative}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (fixed.length > 0 && pointer.node !== node) {
    try {
      mcpWrite(path.join(options.accHome, 'bin', 'acc-cli.json'), `${JSON.stringify({ node, bin: pointer.bin }, null, 2)}\n`, {
        format: 'json',
        backup: false,
      });
    } catch {
      // The entries are fixed; the pointer is refreshed by the next `acc init`.
    }
  }
  if (fixed.length > 0) mcpRepairLog(options.accHome, `repaired ${fixed.join(', ')} -> ${node} ${pointer.bin}`);
  return fixed;
}

function mcpRepairLog(accHome: string, line: string): void {
  try {
    mkdirSync(accHome, { recursive: true, mode: 0o700 });
    appendFileSync(path.join(accHome, 'mcp-repair.log'), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Logging must not break the hook.
  }
}

/** True for the events that start an agent session. */
export function mcpIsSessionStart(target: string, native: string): boolean {
  return (
    (target === 'cursor' && native === 'sessionStart') ||
    (target === 'kiro' && (native === 'agentSpawn' || native === 'SessionStart')) ||
    ((target === 'claude-code' || target === 'codex') && native === 'SessionStart')
  );
}

/** One line for the agent when something was repaired, else an empty string. Never throws. */
export function mcpRepairNote(target: string, native: string, accHome: string): string {
  if (!mcpIsSessionStart(target, native)) return '';
  try {
    const fixed = repairUserMcp({ accHome });
    if (fixed.length === 0) return '';
    return `ACC repaired its MCP entry in ${fixed.map((file) => `~/${file}`).join(', ')} (the path it pointed at was gone). Restart the ACC MCP server or the agent to load it.`;
  } catch (error) {
    mcpRepairLog(accHome, error instanceof Error ? error.message : String(error));
    return '';
  }
}

/** The note on stdout for targets whose session-start output joins the agent context but that never print a handoff. */
export function mcpNoteStdout(target: string, native: string, note: string): string {
  if (!note) return '';
  if ((target === 'claude-code' || target === 'codex') && native === 'SessionStart') return `${note}\n`;
  return '';
}
