import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { probeAgentModels, readModelOption } from './models.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'testing', 'fake-agent.mjs');
const fakeEnv = (extra: Record<string, string> = {}) => ({ ACC_ACP_KIRO: `${process.execPath} ${FAKE}`, ...extra });
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = async (pid: number): Promise<boolean> => {
  for (let i = 0; i < 400; i += 1) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
};

describe('readModelOption', () => {
  it('reads a model config option, including grouped options', () => {
    const found = readModelOption({
      configOptions: [{ id: 'm', category: 'model', type: 'select', currentValue: 'b', options: [{ value: 'a', name: 'A' }, { options: [{ value: 'b' }] }] }],
    });
    expect(found.current).toBe('b');
    expect(found.option?.options).toEqual([
      { value: 'a', name: 'A' },
      { value: 'b', name: 'b' },
    ]);
  });

  it('falls back to the legacy current model, or nothing', () => {
    expect(readModelOption({ models: { currentModelId: 'x' } })).toEqual({ option: null, current: 'x' });
    expect(readModelOption({})).toEqual({ option: null, current: null });
  });
});

describe('probeAgentModels', () => {
  it('lists the models of an agent and closes its process', async () => {
    const pidFile = path.join(mkdtempSync(path.join(tmpdir(), 'acc-probe-')), 'pid');
    const models = await probeAgentModels('kiro', { env: fakeEnv({ FAKE_MODELS: 'fast,smart', FAKE_PID_FILE: pidFile }) });
    expect(models).toEqual(['fast', 'smart']);
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
  });

  it('answers with an empty list when the agent has no choice', async () => {
    expect(await probeAgentModels('kiro', { env: fakeEnv() })).toEqual([]);
  });

  it('rejects after the timeout and still closes the process', async () => {
    const pidFile = path.join(mkdtempSync(path.join(tmpdir(), 'acc-probe-')), 'pid');
    await expect(probeAgentModels('kiro', { timeoutMs: 1500, env: fakeEnv({ FAKE_NEW_DELAY_MS: '20000', FAKE_PID_FILE: pidFile }) })).rejects.toThrow(
      /in time/
    );
    expect(existsSync(pidFile)).toBe(true);
    expect(await gone(Number(readFileSync(pidFile, 'utf8')))).toBe(true);
  });

  it('rejects when the agent refuses session/new', async () => {
    await expect(probeAgentModels('kiro', { env: fakeEnv({ FAKE_NO_NEW: '1' }) })).rejects.toThrow();
  });
});
