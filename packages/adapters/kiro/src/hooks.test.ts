import { describe, expect, it } from 'vitest';
import { materialize, removeAccHooks, type HookPolicy } from '@acc/core';
import { renderKiroHooks } from './index.js';

// Documented format: docs/spec-phase1.md §10.3 (PascalCase triggers, one list of entries).
const SHIM = '/Users/thien/.acc/bin/acc-hook.mjs';
const telemetry = { node: 'node', shim: SHIM };
const resync: HookPolicy[] = [{ event: 'sessionStart', command: 'node "/opt/acc/resync.js" kiro "/opt/acc/acc.js"' }];
const run = (native: string) => `node "${SHIM}" kiro ${native}`;

const TRIGGERS = [
  'SessionStart',
  'Stop',
  'PostToolUse',
  'PostFileCreate',
  'PostFileSave',
  'PostFileDelete',
  'PostTaskExec',
  'PreCompact',
  'SessionEnd',
  'SubagentStop',
];

interface Entry {
  name: string;
  trigger: string;
  action: { type: string; command: string };
  timeout?: number;
}
const entries = (text: string): Entry[] => (JSON.parse(text) as { hooks: Entry[] }).hooks;

describe('kiro hook files match the documented format', () => {
  it('telemetry: PascalCase triggers, command actions, 5 s timeout', () => {
    const [file] = renderKiroHooks([], { telemetry });
    expect(file?.path).toBe('.kiro/hooks/acc-telemetry.json');
    const list = entries(materialize('', file!));
    expect(list.map((entry) => entry.trigger)).toEqual(TRIGGERS);
    for (const entry of list) {
      expect(entry.trigger).toMatch(/^[A-Z][A-Za-z]+$/);
      expect(entry.action).toEqual({ type: 'command', command: run(entry.trigger) });
      expect(entry.timeout).toBe(5);
    }
    expect(JSON.parse(materialize('', file!))).toMatchObject({ version: 'v1' });
  });

  it('re-sync: a single SessionStart entry in acc-resync.json', () => {
    const [file] = renderKiroHooks(resync);
    expect(file?.path).toBe('.kiro/hooks/acc-resync.json');
    expect(entries(materialize('', file!))).toEqual([
      { name: 'acc-resync', trigger: 'SessionStart', action: { type: 'command', command: resync[0]!.command } },
    ]);
  });
});

describe('kiro merge keeps what the user wrote', () => {
  const user = `${JSON.stringify({ version: 'v1', hooks: [{ name: 'mine', trigger: 'Stop', action: { type: 'command', command: './mine.sh' } }] }, null, 2)}\n`;
  const [file] = renderKiroHooks([], { telemetry });

  it('appends ACC entries once after the user entry', () => {
    const merged = entries(materialize(user, file!));
    expect(merged[0]).toEqual({ name: 'mine', trigger: 'Stop', action: { type: 'command', command: './mine.sh' } });
    expect(merged.filter((entry) => entry.name.startsWith('acc-'))).toHaveLength(TRIGGERS.length);
    expect(merged).toHaveLength(TRIGGERS.length + 1);
  });

  it('is idempotent', () => {
    const once = materialize(user, file!);
    expect(materialize(once, file!)).toBe(once);
  });

  it('re-sync and telemetry files do not remove each other', () => {
    const [sync] = renderKiroHooks(resync);
    const both = materialize(materialize(user, file!), sync!);
    expect(entries(both).filter((entry) => entry.name.startsWith('acc-'))).toHaveLength(TRIGGERS.length + 1);
    const again = entries(materialize(both, file!));
    expect(again).toHaveLength(entries(both).length);
    expect(again.filter((entry) => entry.name === 'acc-resync')).toHaveLength(1);
  });

  it('uninstall removes only ACC entries', () => {
    const stripped = removeAccHooks(materialize(user, file!), 'kiro-v1');
    expect(stripped).not.toBeNull();
    expect(entries(stripped!)).toEqual([{ name: 'mine', trigger: 'Stop', action: { type: 'command', command: './mine.sh' } }]);
  });

  it('uninstall of an ACC-only file returns null so the file can be deleted', () => {
    expect(removeAccHooks(materialize('', file!), 'kiro-v1')).toBeNull();
  });
});
