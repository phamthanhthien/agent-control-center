import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import { needsShell, resolveAgent } from './registry.js';

/** The agent's choice of models, from its `configOptions` (category `model`) when it has one. */
export interface ModelOption {
  configId: string;
  current: string;
  options: { value: string; name: string }[];
}

/** Read the models an agent offers from its `session/new` answer: a `model` config option, or the older `models` state. */
export function readModelOption(created: { models?: unknown; configOptions?: unknown }): { option: ModelOption | null; current: string | null } {
  const options = Array.isArray(created.configOptions) ? (created.configOptions as Record<string, unknown>[]) : [];
  const entry = options.find((option) => option.category === 'model' && option.type === 'select' && typeof option.id === 'string');
  if (entry) {
    const flat = (Array.isArray(entry.options) ? (entry.options as unknown[]) : []).flatMap((item) => {
      const row = item as { value?: unknown; name?: unknown; options?: unknown[] };
      return Array.isArray(row.options) ? (row.options as { value?: unknown; name?: unknown }[]) : [row];
    });
    const list = flat
      .filter((row): row is { value: string; name: string } => typeof row.value === 'string')
      .map((row) => ({ value: row.value, name: typeof row.name === 'string' ? row.name : row.value }));
    const current = typeof entry.currentValue === 'string' ? entry.currentValue : (list[0]?.value ?? '');
    return { option: { configId: entry.id as string, current, options: list }, current: current || null };
  }
  const legacy = created.models as { currentModelId?: unknown } | undefined;
  return { option: null, current: typeof legacy?.currentModelId === 'string' ? legacy.currentModelId : null };
}

export const PROBE_TIMEOUT_MS = 8000;

export interface ProbeOptions {
  /** Folder the probe session opens in. Default: the temp folder, so no repository is touched. */
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Give up after this long. The agent process is closed either way. */
  timeoutMs?: number;
}

/**
 * Ask an agent which models it offers, without recording a session: start it, `initialize`, `session/new`, read the model list,
 * and close the process. Resolves with an empty list when the agent offers no choice. Rejects on a timeout or a failure. The
 * agent process never outlives the call.
 */
export async function probeAgentModels(agent: string, options: ProbeOptions = {}): Promise<string[]> {
  const env = { ...process.env, ...options.env };
  const resolved = resolveAgent(agent, env);
  const cwd = options.cwd ?? tmpdir();
  const child = spawn(resolved.command, resolved.args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: needsShell(resolved.command) });
  child.stderr?.resume();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const closeChild = () => {
    if (child.exitCode !== null || child.killed) return;
    child.kill('SIGTERM');
    const hard = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 2000);
    hard.unref();
  };
  const failed = new Promise<never>((_, reject) => {
    child.once('error', (error) => reject(error));
    child.once('exit', (code) => reject(new Error(`${resolved.spec.label} exited (${code ?? 'signal'}) before it listed its models`)));
    timer = setTimeout(() => reject(new Error(`${resolved.spec.label} did not list its models in time`)), options.timeoutMs ?? PROBE_TIMEOUT_MS);
  });
  failed.catch(() => undefined);
  try {
    const run = async (): Promise<string[]> => {
      const stream = acp.ndJsonStream(Writable.toWeb(child.stdin!), Readable.toWeb(child.stdout!) as ReadableStream<Uint8Array>);
      const connection = acp
        .client({ name: 'acc' })
        .onRequest(acp.methods.client.session.requestPermission, () => ({ outcome: { outcome: 'cancelled' as const } }))
        .connect(stream);
      await connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'acc', version: '0.1.0' },
      });
      const created = await connection.agent.request(acp.methods.agent.session.new, { cwd, mcpServers: [] });
      const found = readModelOption(created as { models?: unknown; configOptions?: unknown });
      if (found.option) return found.option.options.map((item) => item.value);
      const legacy = (created as { models?: { availableModels?: { modelId?: unknown }[] } }).models?.availableModels;
      return Array.isArray(legacy) ? legacy.map((item) => item.modelId).filter((id): id is string => typeof id === 'string') : [];
    };
    return await Promise.race([run(), failed]);
  } finally {
    if (timer) clearTimeout(timer);
    closeChild();
  }
}
