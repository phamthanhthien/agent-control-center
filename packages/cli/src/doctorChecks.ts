import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { hooksFileEntryCount, readSpeckitInstall, SPECKIT_NOT_SET_UP } from '@acc/core';
import { accBinPath, kiroCliAgent } from './engine.js';
import { hooksStatus, listWorkspaces, type WorkspaceRef } from './hooks.js';

const MCP_FILES = ['.cursor/mcp.json', '.kiro/settings/mcp.json', '.mcp.json'];
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DoctorCheckOptions {
  workspaces?: WorkspaceRef[];
  home?: string;
  /** PATH to search for a bare `acc`. Defaults to process.env.PATH. */
  pathEnv?: string;
  /** Output of `kiro-cli --version`, or null when kiro-cli is not installed. Defaults to running it. */
  kiroVersion?: string | null;
  now?: number;
  /** Path of the running `bin/acc.js`. Defaults to `accBinPath()`. */
  accBin?: string;
}

function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function onPath(name: string, pathEnv: string): boolean {
  return pathEnv.split(path.delimiter).some((dir) => dir && executable(path.join(dir, name)));
}

export function detectKiroCliVersion(): string | null {
  try {
    return execFileSync('kiro-cli', ['--version'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function mcpEntry(file: string): { command?: string; args?: string[] } | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers?: Record<string, { command?: string; args?: string[] }> };
    return parsed.mcpServers?.['agent-control-center'] ?? parsed.mcpServers?.acc ?? null;
  } catch {
    return null;
  }
}

/** The ACC MCP entry of every managed config must start on the PATH the agent uses, not the one of this shell. */
function mcpChecks(workspaces: WorkspaceRef[], pathEnv: string): string[] {
  const lines: string[] = [];
  for (const workspace of workspaces) {
    for (const rel of MCP_FILES) {
      const file = path.join(workspace.path, ...rel.split('/'));
      if (!existsSync(file)) continue;
      const entry = mcpEntry(file);
      if (!entry?.command) continue;
      const label = `${workspace.id}/${rel}`;
      if (!path.isAbsolute(entry.command)) {
        lines.push(
          onPath(entry.command, pathEnv)
            ? `warn mcp ${label} runs bare "${entry.command}": this shell finds it, agents started from an app may not (acc sync writes absolute paths)`
            : `warn mcp ${label} runs bare "${entry.command}" and it is not on PATH, so the agent has no ACC tools: run acc sync`
        );
      } else if (!executable(entry.command)) {
        lines.push(`warn mcp ${label} command ${entry.command} is not executable: run acc sync`);
      } else if (entry.args?.[0] && path.isAbsolute(entry.args[0]) && !existsSync(entry.args[0])) {
        lines.push(`warn mcp ${label} script ${entry.args[0]} does not exist: run acc sync`);
      } else lines.push(`ok mcp ${label}`);
    }
  }
  return lines;
}

/** Spec Kit per repo: skills indexed, or the way to set it up without installing it for one tool. */
function speckitChecks(workspaces: WorkspaceRef[]): string[] {
  return workspaces.flatMap((workspace) => {
    if (!existsSync(workspace.path)) return [];
    const install = readSpeckitInstall(workspace.path);
    if (!install) return [`warn speckit ${workspace.id}: ${SPECKIT_NOT_SET_UP}. Run: acc speckit install ${workspace.path}`];
    return [
      `ok speckit ${workspace.id}: ${install.skills.length} skills, Spec Kit ${install.version ?? '?'}, integrations ${install.integrations.join(', ') || 'none'}`,
    ];
  });
}

function kiroChecks(workspaces: WorkspaceRef[], home: string, version: string | null): string[] {
  const lines: string[] = [];
  const major = version ? Number(/(\d+)\.\d+/.exec(version)?.[1]) : NaN;
  const agent = kiroCliAgent();
  const ideFiles = workspaces.filter((ws) => {
    const file = path.join(ws.path, '.kiro', 'hooks', 'acc-telemetry.json');
    return existsSync(file) && hooksFileEntryCount(readFileSync(file, 'utf8'), 'kiro-v1', ['telemetry']) > 0;
  });
  if (version === null) {
    lines.push('ok kiro-cli not installed (IDE hooks only)');
  } else if (Number.isFinite(major) && major < 3) {
    lines.push(`ok kiro-cli ${version} reads hooks from agent configs, not .kiro/hooks/*.json`);
    if (!agent) lines.push('warn kiro-cli hooks are off: pick an agent with acc hooks install --target kiro --kiro-agent <name>');
    else {
      const file = path.join(home, '.kiro', 'agents', `${agent}.json`);
      const count = existsSync(file) ? hooksFileEntryCount(readFileSync(file, 'utf8'), 'kiro-agent', ['telemetry']) : 0;
      lines.push(
        count > 0 ? `ok kiro-cli agent ${agent} has ${count} ACC hooks` : `warn kiro-cli agent ${agent} has no ACC hooks: run acc hooks install --target kiro`
      );
    }
  } else {
    lines.push(`ok kiro-cli ${version} reads .kiro/hooks/*.json`);
  }
  if (ideFiles.length > 0) lines.push(`ok kiro IDE hook files in ${ideFiles.length} workspace(s); the IDE runs them only in a trusted workspace`);
  return lines;
}

async function silenceChecks(workspaces: WorkspaceRef[], home: string, now: number): Promise<string[]> {
  const lines: string[] = [];
  const status = await hooksStatus({ workspaces, home });
  for (const row of status.rows) {
    if (!row.installed) continue;
    const name = row.surface ? `kiro ${row.surface === 'ide' ? 'IDE' : 'CLI'}` : row.target;
    const last = row.lastSeenAt ? Date.parse(row.lastSeenAt) : NaN;
    if (!Number.isFinite(last)) lines.push(`warn hooks ${row.workspace} ${name}: installed, no event ever arrived`);
    else if (now - last > DAY_MS) lines.push(`warn hooks ${row.workspace} ${name}: installed, last event ${row.lastSeenAt} (over 24 h ago)`);
    else lines.push(`ok hooks ${row.workspace} ${name}: last event ${row.lastSeenAt}`);
  }
  return lines;
}

/** Checks that need the workspace list and the DB; `doctor()` in engine.ts stays synchronous and file-only. */
export async function doctorChecks(options: DoctorCheckOptions = {}): Promise<string[]> {
  const workspaces = options.workspaces ?? (await listWorkspaces());
  const home = options.home ?? homedir();
  const pathEnv = options.pathEnv ?? process.env.PATH ?? '';
  const version = options.kiroVersion === undefined ? detectKiroCliVersion() : options.kiroVersion;
  const lines = [...mcpChecks(workspaces, pathEnv), ...kiroChecks(workspaces, home, version), ...speckitChecks(workspaces)];
  if (!onPath('acc', pathEnv))
    lines.push('warn acc is not on PATH: install it with npm i -g @phamthanhthien/acc (configs written by acc sync use absolute paths, so agents still work)');
  const bin = options.accBin ?? accBinPath();
  if (bin.split(/[\\/]/).includes('_npx'))
    lines.push(
      `warn acc runs from the npx cache (${bin}): acc sync and acc hooks install write that path, and npm can clear or replace it. Install with npm i -g @phamthanhthien/acc`
    );
  lines.push(...(await silenceChecks(workspaces, home, options.now ?? Date.now())));
  return lines;
}
