import { describe, expect, it } from 'vitest';
import { checkAgent } from './check.js';
import { AGENTS, type ResolvedAgent } from './registry.js';

function agent(script: string | null): ResolvedAgent {
  return { spec: AGENTS.hermes!, command: process.execPath, args: [], ...(script === null ? {} : { check: ['-e', script] }) };
}

describe('checkAgent', () => {
  it('is null for an agent that has no check', async () => {
    expect(await checkAgent(agent(null))).toBeNull();
  });

  it('passes when the check exits 0', async () => {
    expect(await checkAgent(agent("console.log('hermes acp ready')"))).toEqual({ ok: true, output: 'hermes acp ready' });
  });

  it('fails with what the check printed when it exits non-zero', async () => {
    const result = await checkAgent(agent("console.error('missing dependency: agent-client-protocol'); process.exit(1)"));
    expect(result).toEqual({ ok: false, output: 'missing dependency: agent-client-protocol' });
  });

  it('fails when the check does not finish in time', async () => {
    const result = await checkAgent(agent('setInterval(() => {}, 1000)'), { timeoutMs: 200 });
    expect(result?.ok).toBe(false);
    expect(result?.output).toMatch(/Timed out/);
  });

  it('fails when the binary cannot be started', async () => {
    const result = await checkAgent({ spec: AGENTS.hermes!, command: '/nonexistent/hermes', args: [], check: ['--check'] });
    expect(result?.ok).toBe(false);
    expect(result?.output).toMatch(/ENOENT|not found/i);
  });
});
