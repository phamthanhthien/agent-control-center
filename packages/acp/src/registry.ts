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
  /**
   * True when ACC has never run this adapter against the real agent (the agent's CLI or login is not on the machine that built
   * this entry). The UI says so; the agent is still startable.
   */
  untested?: boolean;
  /** The pinned npm package an adapter is launched from, for the UI and the docs. */
  npmPackage?: string;
}

/**
 * An adapter published on npm, started at its exact version. `npm exec --package=<name>@<version>` installs that version into
 * npm's cache on the first start and runs the same files after that: it never follows `latest`. The adapters are not
 * dependencies of ACC because they pull the agents' own native binaries (hundreds of MB), which the published ACC package must
 * not carry. Bump the versions here on purpose, and test the adapter after each bump.
 */
function pinned(name: string, version: string, bin: string): { command: string; args: string[] } {
  return { command: 'npm', args: ['exec', '--yes', '--loglevel=error', `--package=${name}@${version}`, '--', bin] };
}

export const CLAUDE_ACP = { name: '@agentclientprotocol/claude-agent-acp', version: '0.114.0', bin: 'claude-agent-acp' } as const;
export const CODEX_ACP = { name: '@agentclientprotocol/codex-acp', version: '2.12.1', bin: 'codex-acp' } as const;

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
  claude: {
    id: 'claude',
    label: 'Claude Code',
    target: 'claude-code',
    commands: [pinned(CLAUDE_ACP.name, CLAUDE_ACP.version, CLAUDE_ACP.bin)],
    untested: true,
    npmPackage: `${CLAUDE_ACP.name}@${CLAUDE_ACP.version}`,
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    target: 'codex',
    commands: [pinned(CODEX_ACP.name, CODEX_ACP.version, CODEX_ACP.bin)],
    untested: true,
    npmPackage: `${CODEX_ACP.name}@${CODEX_ACP.version}`,
  },
};

export const AGENT_IDS = Object.keys(AGENTS);

export function isAgentId(value: string): boolean {
  return Object.prototype.hasOwnProperty.call(AGENTS, value);
}

/** The agent id of a session's `target_id` (`claude-code` is run by the `claude` agent). Undefined for a target ACC cannot run. */
export function agentForTarget(target: string): string | undefined {
  return Object.values(AGENTS).find((spec) => spec.target === target)?.id;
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
  if (spec.npmPackage) throw new Error(`${spec.label} needs npm on the PATH: it starts ${spec.npmPackage} through \`npm exec\``);
  throw new Error(`${spec.label} is not installed: none of ${spec.commands.map((c) => c.command).join(', ')} is on the PATH`);
}
