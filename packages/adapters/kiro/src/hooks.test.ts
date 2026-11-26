import { describe, expect, it } from 'vitest';
import { materialize, removeAccHooks, type HookPolicy } from '@acc/core';
import { kiroCliAgentPath, renderKiroHooks, validKiroAgentName } from './index.js';

// Documented format: docs/spec-phase1.md §10.3 (PascalCase triggers, one list of entries).
const SHIM = '/Users/thien/.acc/bin/acc-hook.mjs';
const telemetry = { node: 'node', shim: SHIM };
const resync: HookPolicy[] = [{ event: 'sessionStart', command: 'node "/opt/acc/resync.js" kiro "/opt/acc/acc.js"' }];
const run = (native: string) => `node "${SHIM}" kiro ${native}`;

const TRIGGERS = [
  'SessionStart',
  'UserPromptSubmit',
  'Stop',
  'PostToolUse',
  'PostFileCreate',
  'PostFileSave',
  'PostFileDelete',
  'PostTaskExec',
  'PreCompact',
  'SessionEnd',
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

// kiro-cli 2.27.1: hooks live in the agent config as `"hooks": { "<camelCase>": [{ "matcher"?, "command" }] }`.
// The shape of the owner's own agent comes from ~/.kiro/agents/kirocrew-conductor.json (names and command redacted).
describe('kiro-cli 2.x agent config', () => {
  const run2 = (native: string) => `node "${SHIM}" kiro ${native}`;
  const [agentFile] = renderKiroHooks(resync, { telemetry, cliAgent: 'acc' }).filter((file) => file.hooksFormat === 'kiro-agent');
  const owner = `${JSON.stringify(
    {
      name: 'mine',
      description: 'my agent',
      tools: ['execute_bash', 'fs_read'],
      allowedTools: ['fs_read'],
      resources: ['file://README.md'],
      hooks: {
        postToolUse: [{ matcher: 'execute_bash', command: 'echo "$(date)" >> /tmp/audit.log' }],
        stop: [{ command: './mine-stop.sh' }],
      },
    },
    null,
    2
  )}\n`;
  const hooksOf = (text: string) => (JSON.parse(text) as { hooks: Record<string, { command: string; matcher?: string }[]> }).hooks;

  it('is written to ~/.kiro/agents/<agent>.json at user scope', () => {
    expect(agentFile?.path).toBe('.kiro/agents/acc.json');
    expect(agentFile?.scope).toBe('user');
    expect(kiroCliAgentPath('x')).toBe('.kiro/agents/x.json');
  });

  it('creates a dedicated agent with camelCase events only', () => {
    const created = JSON.parse(materialize('', agentFile!)) as {
      name: string;
      tools: string[];
      includeMcpJson: boolean;
      resources: string[];
      hooks: Record<string, { command: string }[]>;
    };
    expect(created).toMatchObject({ name: 'acc', tools: ['*'], includeMcpJson: true });
    expect(created.resources).toEqual(expect.arrayContaining(['file://.kiro/steering/**/*.md', 'skill://.kiro/skills/*/SKILL.md']));
    expect(Object.keys(created.hooks).sort()).toEqual(['agentSpawn', 'postToolUse', 'stop', 'userPromptSubmit']);
    expect(created.hooks.postToolUse).toEqual([{ command: run2('postToolUse') }]);
    expect(created.hooks.agentSpawn).toEqual([{ command: run2('agentSpawn') }, { command: resync[0]!.command }]);
  });

  it('appends to the hooks of an agent the owner already has and keeps every other key', () => {
    const merged = materialize(owner, agentFile!);
    const parsed = JSON.parse(merged) as Record<string, unknown>;
    expect(parsed).toMatchObject({ name: 'mine', tools: ['execute_bash', 'fs_read'], allowedTools: ['fs_read'], resources: ['file://README.md'] });
    const hooks = hooksOf(merged);
    expect(hooks.postToolUse?.[0]).toEqual({ matcher: 'execute_bash', command: 'echo "$(date)" >> /tmp/audit.log' });
    expect(hooks.postToolUse).toHaveLength(2);
    expect(hooks.stop?.[0]).toEqual({ command: './mine-stop.sh' });
    expect(hooks.stop).toHaveLength(2);
    expect(parsed).not.toHaveProperty('version');
  });

  it('is idempotent', () => {
    const once = materialize(owner, agentFile!);
    expect(materialize(once, agentFile!)).toBe(once);
  });

  it('uninstall gives the owner hooks back and deletes a file ACC created', () => {
    expect(JSON.parse(removeAccHooks(materialize(owner, agentFile!), 'kiro-agent')!)).toEqual(JSON.parse(owner));
    expect(removeAccHooks(materialize('', agentFile!), 'kiro-agent')).toBeNull();
  });

  it('writes nothing for kiro-cli until an agent is chosen, and never into kirocrew agents', () => {
    expect(renderKiroHooks(resync, { telemetry }).some((file) => file.hooksFormat === 'kiro-agent')).toBe(false);
    expect(renderKiroHooks(resync, { telemetry, cliAgent: 'kirocrew-conductor' }).some((file) => file.hooksFormat === 'kiro-agent')).toBe(false);
    expect(validKiroAgentName('kirocrew-conductor')).toBe(false);
    expect(validKiroAgentName('../x')).toBe(false);
    expect(validKiroAgentName('acc')).toBe(true);
  });
});

describe('kiro IDE file registers only triggers the IDE knows', () => {
  it('has no SubagentStop (IDE 1.4.154: "Hook trigger is not a recognized name") and states the tool matcher', () => {
    const [file] = renderKiroHooks([], { telemetry });
    const list = entries(materialize('', file!)) as (Entry & { matcher?: string })[];
    expect(list.map((entry) => entry.trigger)).not.toContain('SubagentStop');
    expect(list.find((entry) => entry.trigger === 'PostToolUse')?.matcher).toBe('*');
  });
});
