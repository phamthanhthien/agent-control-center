import { spawn } from 'node:child_process';
import { needsShell, type ResolvedAgent } from './registry.js';

export interface AgentCheck {
  ok: boolean;
  /** The first lines the check printed (stdout and stderr), cut to a short text for the UI. */
  output: string;
}

const MAX_OUTPUT = 600;

/**
 * Run the agent's own dependency check (`hermes acp --check`): the process exits 0 when it can serve ACP. Nothing is
 * configured or sent to a provider. Returns `null` when the agent has no check. A missing binary, a timeout or a non-zero
 * exit is `ok: false` with what the process said.
 */
export function checkAgent(resolved: ResolvedAgent, options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): Promise<AgentCheck | null> {
  if (!resolved.check) return Promise.resolve(null);
  const timeoutMs = options.timeoutMs ?? 10_000;
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const done = (check: AgentCheck): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: check.ok, output: check.output.trim().slice(0, MAX_OUTPUT) });
    };
    let child;
    try {
      child = spawn(resolved.command, resolved.check!, {
        env: { ...process.env, ...options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: needsShell(resolved.command),
      });
    } catch (error) {
      resolve({ ok: false, output: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      done({ ok: false, output: `${output}\nTimed out after ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
    const collect = (chunk: Buffer): void => {
      output = (output + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.once('error', (error) => done({ ok: false, output: error.message }));
    child.once('close', (code) => done({ ok: code === 0, output }));
  });
}
