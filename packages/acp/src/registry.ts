import { accessSync, constants } from 'node:fs';
import path from 'node:path';

/**
 * The agents ACC can run over ACP. One entry each, so Claude Code or Codex can be added later without touching the host.
 * `commands` are tried in order; the first one that is on the PATH wins. `ACC_ACP_<ID>` (for example `ACC_ACP_KIRO`) replaces
 * them with one command line, split on spaces: tests use it to start a fake agent, and it lets a user point at another binary.
 */
export interface AgentSpec {
  id: string;
  label: string;
  /** `agent_sessions.target_id` of the sessions it records. */
  target: string;
  commands: { command: string; args: string[] }[];
}

export const AGENTS: Record<string, AgentSpec> = {
  kiro: {
    id: 'kiro',
    label: 'Kiro',
    target: 'kiro',
    commands: [
      { command: 'kiro-cli-chat', args: ['acp'] },
      { command: 'kiro-cli', args: ['acp'] },
    ],
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    target: 'cursor',
    commands: [{ command: 'cursor-agent', args: ['acp'] }],
  },
};

export const AGENT_IDS = Object.keys(AGENTS);

export function isAgentId(value: string): boolean {
  return Object.prototype.hasOwnProperty.call(AGENTS, value);
}

function onPath(command: string, env: NodeJS.ProcessEnv): string | null {
  if (command.includes('/') || command.includes('\\')) {
    try {
      accessSync(command, constants.X_OK);
      return command;
    } catch {
      return null;
    }
  }
  const exts = process.platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const full = path.join(dir, command + ext);
      try {
        accessSync(full, constants.X_OK);
        return full;
      } catch {
        // Not here: try the next folder.
      }
    }
  }
  return null;
}

export interface ResolvedAgent {
  spec: AgentSpec;
  command: string;
  args: string[];
}

/** The command line to start an agent, or an error that names what was tried. */
export function resolveAgent(id: string, env: NodeJS.ProcessEnv = process.env): ResolvedAgent {
  const spec = AGENTS[id];
  if (!spec) throw new Error(`Unknown agent "${id}". Known agents: ${AGENT_IDS.join(', ')}`);
  const override = env[`ACC_ACP_${id.toUpperCase()}`]?.trim();
  if (override) {
    const [command, ...args] = override.split(/\s+/);
    return { spec, command: command!, args };
  }
  for (const candidate of spec.commands) {
    const found = onPath(candidate.command, env);
    if (found) return { spec, command: found, args: candidate.args };
  }
  throw new Error(`${spec.label} is not installed: none of ${spec.commands.map((c) => c.command).join(', ')} is on the PATH`);
}
