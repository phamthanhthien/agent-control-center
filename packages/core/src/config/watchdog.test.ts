import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseAgent } from './load.js';
import { resolveRoles } from './roles.js';
import { DEFAULT_WATCHDOG_SETTINGS, loadWatchdogSettings } from './watchdog.js';

let home: string;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-watchdog-config-'));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

it('loads defaults, clamps thresholds and disables invalid settings', () => {
  expect(loadWatchdogSettings(home)).toEqual({ settings: DEFAULT_WATCHDOG_SETTINGS });
  const file = path.join(home, 'watchdog.json');
  writeFileSync(file, '{"stuckMinutes":-9,"failureCount":999,"contextPct":90.4}');
  expect(loadWatchdogSettings(home)).toEqual({ settings: { ...DEFAULT_WATCHDOG_SETTINGS, stuckMinutes: 2, failureCount: 500, contextPct: 90 } });
  writeFileSync(file, '{"enabled":false}');
  expect(loadWatchdogSettings(home)).toEqual({ settings: null });
  writeFileSync(file, '{"stuckMinutes":"2"}');
  expect(loadWatchdogSettings(home)).toMatchObject({ settings: null, error: expect.stringContaining('watchdog.json') });
  writeFileSync(file, '{"stuckMinutes":');
  expect(loadWatchdogSettings(home)).toMatchObject({ settings: null, error: expect.stringContaining('watchdog.json') });
});

it('resolves both starter roles with the expected tools, tiers and policy inputs', () => {
  const preset = (name: string) => {
    const file = path.resolve(import.meta.dirname, '../../../../registry/agents', name + '.md');
    return parseAgent(readFileSync(file, 'utf8'), file);
  };
  expect(resolveRoles([preset('explore'), preset('verifier')], null).roles).toMatchObject([
    { name: 'explore', position: 'specialist', model: 'fast', effort: 'low', readOnly: true, tools: ['read', 'grep', 'glob'] },
    { name: 'verifier', position: 'specialist', model: 'balanced', effort: 'medium', readOnly: true, commands: ['pnpm', 'npm', 'npx', 'node'] },
  ]);
});

it.each([
  'tools: [shell]\ncommands: [node]',
  'readOnly: true\ntools: [read]\ncommands: [node]',
  'readOnly: true\ntools: [shell]\ncommands: [bash]',
  'readOnly: true\ntools: [shell]\ncommands: [pwsh]',
  'readOnly: true\ntools: [shell]\ncommands: [cmd.exe]',
])('rejects invalid command allowlists (%s)', (fields) => {
  expect(() => parseAgent('---\nname: demo\ndescription: Demo\n' + fields + '\n---\nbody\n', 'demo.md')).toThrow();
});
