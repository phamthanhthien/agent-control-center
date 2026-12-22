import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRegistry } from './load.js';
import { parseAgent } from './load.js';
import { agentFrontmatterSchema, rolesFileSchema, roleNameSchema } from './role-schema.js';
import {
  DEFAULT_TIERS,
  MANAGED_AGENT_MARKER,
  agentFileName,
  buildLaunchFlags,
  claudeExportOn,
  exportedRoles,
  formatArgv,
  hasManagedMarker,
  mapTools,
  mergeTiers,
  renderClaudeAgent,
  resolveEffort,
  resolveModel,
  resolveRole,
  resolveRoles,
} from './roles.js';
import { editRolesFile, loadRoleOverrides, rolesFilePath, setRoleFields, setWorkspaceExport, unsetRoleFields } from './roles-file.js';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const registry = loadRegistry(ROOT).agents;
const previous = process.env.ACC_HOME;
let home: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-roles-'));
  process.env.ACC_HOME = home;
});
afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

function overrides(text: string) {
  writeFileSync(path.join(home, 'roles.yaml'), text);
  const loaded = loadRoleOverrides();
  expect(loaded.error).toBeUndefined();
  return loaded.data;
}

const role = (name: string, data = overrides('schemaVersion: 1\n'), workspaceId?: string) => {
  const found = resolveRole(name, registry, data, workspaceId);
  if (!found) throw new Error(`no role ${name}`);
  return found;
};

describe('role schema', () => {
  it('parses every agent file of the registry, new presets and the old reviewer', () => {
    expect(registry.map((agent) => agent.name)).toEqual([
      'advisor',
      'chief',
      'code-reviewer',
      'debugger',
      'director',
      'explore',
      'explorer',
      'frontend-architect',
      'planner',
      'researcher',
      'reviewer',
      'security-auditor',
      'specialist',
      'test-engineer',
      'verifier',
      'worker',
    ]);
    expect(registry.find((agent) => agent.name === 'reviewer')?.model).toBe('inherit');
    expect(registry.find((agent) => agent.name === 'code-reviewer')?.enabled).toBe(false);
    expect(registry.find((agent) => agent.name === 'debugger')?.readOnly).toBe(true);
  });

  it('keeps an old file with only name, description, tools and model valid', () => {
    const parsed = parseAgent('---\nname: old\ndescription: Old.\ntools: [read]\nmodel: inherit\n---\nbody\n', 'old.md');
    expect(parsed.roleType).toBe('custom');
    expect(parsed.enabled).toBe(true);
  });

  const base = { name: 'x', description: 'd' };
  it('accepts each new field and rejects values outside it', () => {
    expect(agentFrontmatterSchema.safeParse({ ...base, roleType: 'planner', effort: 'xhigh', model: 'opus[1m]', advisorModel: 'none' }).success).toBe(true);
    expect(agentFrontmatterSchema.safeParse({ ...base, roleType: 'boss' }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, effort: 'ultracode' }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, model: 'a b' }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, model: 'a;rm' }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, tools: ['telepathy'] }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, tools: ['mcp:codegraph'] }).success).toBe(true);
    expect(agentFrontmatterSchema.safeParse({ ...base, overrides: { vim: {} } }).success).toBe(false);
  });

  it('rejects unknown keys such as env or token', () => {
    expect(agentFrontmatterSchema.safeParse({ ...base, env: { A: 'b' } }).success).toBe(false);
    expect(rolesFileSchema.safeParse({ schemaVersion: 1, roles: { x: { description: 'd', apiKey: 'k' } } }).success).toBe(false);
  });

  it('rejects Windows device names, also with an extension, and names over 64 characters', () => {
    for (const name of ['con', 'nul', 'com1', 'lpt9', 'aux', 'prn', 'nul.md', 'com1.txt']) expect(roleNameSchema.safeParse(name).success, name).toBe(false);
    expect(roleNameSchema.safeParse('a'.repeat(64)).success).toBe(true);
    expect(roleNameSchema.safeParse('a'.repeat(65)).success).toBe(false);
    expect(roleNameSchema.safeParse('Planner').success).toBe(false);
    expect(roleNameSchema.safeParse('console').success).toBe(true);
  });

  it('treats readOnly with edit or write as an error and readOnly with shell as a warning', () => {
    expect(agentFrontmatterSchema.safeParse({ ...base, readOnly: true, tools: ['read', 'edit'] }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, readOnly: true, tools: ['write'] }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, readOnly: true, overrides: { 'claude-code': { tools: ['Edit'] } } }).success).toBe(false);
    expect(agentFrontmatterSchema.safeParse({ ...base, readOnly: true, tools: ['shell'] }).success).toBe(true);
    const warned = resolveRoles([parseAgent('---\nname: sh\ndescription: d\nreadOnly: true\ntools: [shell]\n---\n', 'sh.md')], null);
    expect(warned.roles).toHaveLength(1);
    expect(warned.issues.map((issue) => issue.severity)).toEqual(['warn']);
  });

  it('refuses two registry roles with the same name', () => {
    const one = parseAgent('---\nname: dup\ndescription: d\n---\n', 'registry/agents/a.md');
    const two = parseAgent('---\nname: dup\ndescription: d\n---\n', 'registry/agents/b.md');
    const result = resolveRoles([one, two], null);
    expect(result.roles).toHaveLength(1);
    expect(result.issues[0]?.message).toContain('duplicate role dup');
  });
});

describe('role precedence', () => {
  it('uses the role type defaults, then the registry, then the machine, then the workspace', () => {
    const plain = resolveRoles([parseAgent('---\nname: bare\ndescription: d\nroleType: worker\n---\nb\n', 'bare.md')], null).roles[0];
    expect(plain).toMatchObject({ model: 'balanced', effort: 'medium', readOnly: false, advisorModel: 'strong' });
    expect(plain?.sources.model).toBe('default');

    expect(role('planner')).toMatchObject({ model: 'strong', effort: 'high', readOnly: true });
    expect(role('planner').sources.model).toBe('default');

    const withRegistry = resolveRoles([parseAgent('---\nname: bare\ndescription: d\nroleType: worker\nmodel: fast\n---\n', 'bare.md')], null).roles[0];
    expect(withRegistry).toMatchObject({ model: 'fast', effort: 'medium' });
    expect(withRegistry?.sources.model).toBe('registry');

    const data = overrides(
      'schemaVersion: 1\nroles:\n  worker: { effort: high }\nworkspaces:\n  shop:\n    roles:\n      worker: { effort: max, model: strong }\n'
    );
    expect(role('worker', data).effort).toBe('high');
    expect(role('worker', data).sources.effort).toBe('machine');
    expect(role('worker', data, 'shop')).toMatchObject({ effort: 'max', model: 'strong' });
    expect(role('worker', data, 'shop').sources.effort).toBe('workspace');
    expect(role('worker', data, 'other').effort).toBe('high');
  });

  it('replaces arrays and merges per-tool overrides field by field', () => {
    const data = overrides(
      [
        'schemaVersion: 1',
        'roles:',
        '  explorer:',
        '    tools: [read]',
        '    overrides: { kiro: { model: claude-haiku-5.5 } }',
        'workspaces:',
        '  shop:',
        '    roles:',
        '      explorer:',
        '        overrides: { kiro: { effort: high } }',
        '',
      ].join('\n')
    );
    expect(role('explorer', data).tools).toEqual(['read']);
    expect(role('explorer', data, 'shop').overrides.kiro).toEqual({ model: 'claude-haiku-5.5', effort: 'high' });
  });

  it('lets a machine layer set an empty tool list and advisorModel none clears a lower advisor', () => {
    const data = overrides('schemaVersion: 1\nroles:\n  planner: { tools: [] }\n  worker: { advisorModel: none }\n');
    expect(role('planner', data).tools).toEqual([]);
    expect(role('worker', data).advisorModel).toBe('none');
    expect(buildLaunchFlags(role('worker', data), 'claude-code').argv).toEqual(['--model', 'sonnet', '--effort', 'medium']);
  });

  it('defines a new role in roles.yaml and needs a description for it', () => {
    const data = overrides(
      'schemaVersion: 1\nroles:\n  sql-checker:\n    description: Checks SQL.\n    roleType: reviewer\n    model: balanced\n    prompt: |\n      Check it.\n  ghost: { model: fast }\n'
    );
    const result = resolveRoles(registry, data);
    const created = result.roles.find((item) => item.name === 'sql-checker');
    expect(created).toMatchObject({ model: 'balanced', readOnly: true, body: 'Check it.\n' });
    expect(result.roles.some((item) => item.name === 'ghost')).toBe(false);
    expect(result.issues.some((issue) => issue.file === 'roles.yaml' && issue.message.includes('ghost'))).toBe(true);
  });

  it('refuses a resolved readOnly role that lists edit, although each layer is valid alone', () => {
    const custom = parseAgent('---\nname: scribe\ndescription: d\ntools: [read, edit]\n---\n', 'scribe.md');
    const data = overrides('schemaVersion: 1\nroles:\n  scribe: { readOnly: true }\n');
    const result = resolveRoles([custom], data);
    expect(result.roles).toHaveLength(0);
    expect(result.issues[0]?.message).toContain('readOnly: true cannot list edit or write');
    expect(resolveRoles([custom], null).roles).toHaveLength(1);
  });

  it('rejects a roles.yaml entry that is readOnly and lists edit', () => {
    writeFileSync(path.join(home, 'roles.yaml'), 'schemaVersion: 1\nroles:\n  worker: { readOnly: true, tools: [edit] }\n');
    expect(loadRoleOverrides().error).toContain('readOnly: true cannot list edit or write');
  });

  it('falls back to the registry for a whole file that fails validation', () => {
    writeFileSync(path.join(home, 'roles.yaml'), 'schemaVersion: 1\nroles:\n  worker: { effort: turbo }\n');
    const loaded = loadRoleOverrides();
    expect(loaded.data).toBeNull();
    expect(loaded.error).toContain('roles.worker.effort');
    expect(resolveRole('worker', registry, loaded.data)?.effort).toBe('medium');
  });

  it('warns when the advisor tier is below the model tier, and for an advisor with an advisor', () => {
    const data = overrides('schemaVersion: 1\nroles:\n  planner: { advisorModel: fast }\n  advisor: { advisorModel: strong }\n');
    const messages = resolveRoles(registry, data).issues.map((issue) => issue.message);
    expect(messages.some((message) => message.includes('role planner') && message.includes('below'))).toBe(true);
    expect(messages.some((message) => message.includes('role advisor') && message.includes('does not get an advisor'))).toBe(true);
  });

  it('selects the roles to export: enabled, in the only list, and not switched off for Claude Code', () => {
    const data = overrides(
      'schemaVersion: 1\nroles:\n  reviewer: { enabled: false }\n  explorer: { overrides: { claude-code: { enabled: false } } }\nworkspaces:\n  shop:\n    export: { claude-code: true }\n    only: [planner, worker, explorer, reviewer]\n'
    );
    const roles = resolveRoles(registry, data).roles;
    expect(claudeExportOn(data, 'shop')).toBe(true);
    expect(claudeExportOn(data, 'other')).toBe(false);
    expect(claudeExportOn(data, '__proto__')).toBe(false);
    expect(exportedRoles(roles, data, 'shop').map((item) => item.name)).toEqual(['planner', 'worker']);
    expect(exportedRoles(roles, data, 'other').map((item) => item.name)).toEqual([
      'advisor',
      'chief',
      'director',
      'explore',
      'planner',
      'researcher',
      'specialist',
      'verifier',
      'worker',
    ]);
  });
});

describe('model and effort tables', () => {
  const tiers = mergeTiers();
  it('maps tiers per tool and passes literal ids through', () => {
    expect(resolveModel('strong', 'claude-code', tiers)).toEqual({ value: 'opus', from: 'tier' });
    expect(resolveModel('balanced', 'kiro', tiers).value).toBe('claude-sonnet-5.5');
    expect(resolveModel('fast', 'kiro', tiers).value).toBe('claude-haiku-5.5');
    expect(resolveModel('gpt-5.6-sol', 'kiro', tiers)).toEqual({ value: 'gpt-5.6-sol', from: 'literal' });
    expect(resolveModel('inherit', 'codex', tiers)).toEqual({ value: null, from: 'inherit' });
    for (const tool of ['codex', 'cursor', 'acp'] as const) {
      const unmapped = resolveModel('strong', tool, tiers);
      expect(unmapped.value).toBeNull();
      expect(unmapped.warning?.code).toBe('tier-unmapped');
    }
    expect(mergeTiers({ codex: { strong: 'gpt-x' } }).codex?.strong).toBe('gpt-x');
    expect(DEFAULT_TIERS.codex).toBeUndefined();
  });

  it('clamps effort for Codex and Cursor only', () => {
    expect(resolveEffort('max', 'codex')).toMatchObject({ value: 'xhigh', warning: { code: 'effort-clamped' } });
    expect(resolveEffort('xhigh', 'codex')).toEqual({ value: 'xhigh' });
    expect(resolveEffort('max', 'cursor')).toMatchObject({ value: 'high', warning: { code: 'effort-clamped' } });
    expect(resolveEffort('xhigh', 'cursor')).toMatchObject({ value: 'high' });
    expect(resolveEffort('max', 'claude-code')).toEqual({ value: 'max' });
    expect(resolveEffort('max', 'kiro')).toEqual({ value: 'max' });
    expect(resolveEffort('inherit', 'kiro')).toEqual({ value: null });
  });

  it('maps tool names per tool and drops an MCP server name that has no safe spelling', () => {
    expect(mapTools(['read', 'shell', 'mcp:codegraph', 'mcp:a__b', 'edit', 'write'], 'claude-code')).toEqual([
      'Read',
      'Bash',
      'mcp__codegraph',
      'Edit',
      'Write',
    ]);
    expect(mapTools(['read', 'edit', 'write', 'mcp:codegraph', 'task'], 'kiro')).toEqual(['fs_read', 'fs_write', '@codegraph', 'subagent']);
  });
});

describe('launch flags', () => {
  it('builds the examples of the spec', () => {
    expect(buildLaunchFlags(role('worker'), 'claude-code').argv).toEqual(['--model', 'sonnet', '--effort', 'medium', '--advisor', 'opus']);
    expect(buildLaunchFlags(role('explorer'), 'claude-code').argv).toEqual(['--model', 'haiku', '--effort', 'low', '--tools', 'Read,Grep,Glob']);
    expect(buildLaunchFlags(role('worker'), 'kiro').argv).toEqual(['--model', 'claude-sonnet-5.5', '--effort', 'medium']);
    const planner = buildLaunchFlags(role('planner'), 'kiro');
    expect(planner.argv).toEqual(['--model', 'claude-opus-5.5', '--effort', 'high']);
    expect(planner.warnings.map((warning) => warning.code)).toEqual(['read-only-not-enforced']);
    expect(planner.effective.readOnly).toBe('advisory');
    const researcher = buildLaunchFlags(role('researcher'), 'codex');
    expect(researcher.argv).toEqual(['-s', 'read-only', '-c', 'model_reasoning_effort="medium"']);
    expect(researcher.warnings.map((warning) => warning.code)).toEqual(['tier-unmapped']);
    expect(researcher.effective.readOnly).toBe('enforced');
  });

  it('uses --agent instead of --tools when the role is an exported agent file', () => {
    expect(buildLaunchFlags(role('explorer'), 'claude-code', { agentFile: true }).argv).toEqual(['--model', 'haiku', '--effort', 'low', '--agent', 'explorer']);
  });

  it('marks Cursor results untested and an inherit role as no flags', () => {
    const cursor = buildLaunchFlags(role('worker'), 'cursor', { tiers: mergeTiers({ cursor: { balanced: 'm1' } }) });
    expect(cursor.untested).toBe(true);
    expect(cursor.argv).toEqual(['-m', 'm1', '--reasoning-effort', 'medium']);
    expect(buildLaunchFlags(role('reviewer'), 'claude-code').argv).toEqual(['--tools', 'Read,Grep']);
    expect(buildLaunchFlags(role('reviewer'), 'kiro').argv).toEqual([]);
  });

  it('honours per-tool overrides, including a switched-off tool', () => {
    const data = overrides(
      'schemaVersion: 1\nroles:\n  worker:\n    overrides:\n      kiro: { model: gpt-5.6-sol, effort: max, enabled: true }\n      codex: { enabled: false }\n'
    );
    expect(buildLaunchFlags(role('worker', data), 'kiro').argv).toEqual(['--model', 'gpt-5.6-sol', '--effort', 'max']);
    const off = buildLaunchFlags(role('worker', data), 'codex');
    expect(off.argv).toEqual([]);
    expect(off.warnings[0]?.code).toBe('tool-disabled');
  });

  it('reports environment variables that beat ACC, from an injected env and never from process.env', () => {
    const codes = (env: Record<string, string>) => buildLaunchFlags(role('worker'), 'claude-code', { env }).warnings.map((warning) => warning.code);
    expect(codes({})).toEqual([]);
    expect(codes({ CLAUDE_CODE_EFFORT_LEVEL: 'max' })).toEqual(['env-effort-override']);
    expect(codes({ CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' })).toEqual(['env-subagent-model']);
    expect(codes({ CLAUDE_CODE_SUBAGENT_MODEL: 'haiku', CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' })).toEqual(['env-subagent-model-forced']);
    expect(codes({ ANTHROPIC_DEFAULT_SONNET_MODEL: 'x' })).toEqual(['env-alias']);
    expect(codes({ ANTHROPIC_DEFAULT_OPUS_MODEL: 'x' })).toEqual([]);
    const inherit = buildLaunchFlags(role('reviewer'), 'claude-code', { env: { ANTHROPIC_MODEL: 'm', CLAUDE_CODE_SUBAGENT_EFFORT: 'low' } });
    expect(inherit.warnings.map((warning) => warning.code).sort()).toEqual(['env-model', 'env-subagent-effort']);
  });
});

describe('formatArgv', () => {
  it('quotes for posix with single quotes', () => {
    expect(formatArgv(['--model', 'a b', "it's", 'k="v"', 'x=1', ''], 'posix')).toBe(`--model 'a b' 'it'\\''s' 'k="v"' x=1 ''`);
  });
  it('quotes for PowerShell by doubling single quotes', () => {
    expect(formatArgv(['a b', "it's", 'k="v"'], 'powershell')).toBe(`'a b' 'it''s' 'k="v"'`);
  });
  it('quotes for cmd with double quotes and refuses % and !', () => {
    expect(formatArgv(['a b', 'k="v"'], 'cmd')).toBe('"a b" "k=\\"v\\""');
    expect(() => formatArgv(['100%'], 'cmd')).toThrow('cmd cannot quote');
    expect(() => formatArgv(['hi!'], 'cmd')).toThrow('cmd cannot quote');
  });
});

describe('renderClaudeAgent', () => {
  it('writes the marker on line 2 and the opening --- on line 1', () => {
    const text = renderClaudeAgent(role('planner'));
    const lines = text.split('\n');
    expect(lines[0]).toBe('---');
    expect(lines[1]).toContain(MANAGED_AGENT_MARKER);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r');
    expect(hasManagedMarker(text)).toBe(true);
    expect(hasManagedMarker(text.replace(/\n/g, '\r\n'))).toBe(true);
    expect(hasManagedMarker('---\nname: x\n---\n')).toBe(false);
    expect(agentFileName(text)).toBe('planner');
  });

  it('omits effort for inherit and tools when empty, and adds disallowedTools for read-only roles', () => {
    const reviewer = renderClaudeAgent(role('reviewer'));
    expect(reviewer).toContain('model: inherit');
    expect(reviewer).not.toContain('effort:');
    expect(reviewer).toContain('disallowedTools: Edit, Write, NotebookEdit');
    const worker = renderClaudeAgent(role('worker'));
    expect(worker).not.toContain('tools:');
    expect(worker).not.toContain('disallowedTools');
    expect(worker).toContain('model: sonnet');
    expect(worker).toContain('effort: medium');
    expect(worker).not.toContain('advisor');
  });

  it('uses the per-tool override name for the agent name', () => {
    const data = overrides(
      'schemaVersion: 1\nroles:\n  explorer:\n    overrides: { claude-code: { name: Explore, model: haiku, tools: [Read, "Bash(git log *)"] } }\n'
    );
    const text = renderClaudeAgent(role('explorer', data));
    expect(text).toContain('\nname: Explore\n');
    expect(text).toContain('\ntools: Read, Bash(git log *)\n');
  });

  it('is identical across runs and when the body has CRLF', () => {
    const one = renderClaudeAgent(role('worker'));
    expect(renderClaudeAgent(role('worker'))).toBe(one);
    const crlf = { ...role('worker'), body: role('worker').body.replace(/\n/g, '\r\n') };
    expect(renderClaudeAgent(crlf)).toBe(one);
  });
});

describe('roles.yaml editing', () => {
  it('sets and unsets fields, keeps comments and writes LF', () => {
    writeFileSync(path.join(home, 'roles.yaml'), 'schemaVersion: 1\n# my note\nroles:\n  worker: { effort: high } # keep\n');
    setRoleFields('worker', { model: 'strong' });
    setRoleFields('worker', { effort: 'low' }, { workspaceId: 'shop', tool: 'kiro' });
    const text = readFileSync(rolesFilePath(), 'utf8');
    expect(text).toContain('# my note');
    expect(text).toContain('# keep');
    expect(text).not.toContain('\r');
    expect(loadRoleOverrides().data?.workspaces?.shop?.roles?.worker?.overrides?.kiro?.effort).toBe('low');
    unsetRoleFields('worker', ['model']);
    unsetRoleFields('worker', [], { workspaceId: 'shop', tool: 'kiro' });
    const data = loadRoleOverrides().data;
    expect(data?.roles?.worker).toEqual({ effort: 'high' });
    expect(data?.workspaces).toBeUndefined();
  });

  it('leaves the file unchanged when the result is invalid or a check refuses it', () => {
    writeFileSync(path.join(home, 'roles.yaml'), 'schemaVersion: 1\n');
    const before = readFileSync(rolesFilePath(), 'utf8');
    expect(() => setRoleFields('worker', { effort: 'turbo' })).toThrow();
    expect(() => setRoleFields('worker', { model: 'a b' })).toThrow();
    expect(() => setRoleFields('worker', { effort: 'low' }, {}, { check: () => 'no' })).toThrow('no');
    expect(readFileSync(rolesFilePath(), 'utf8')).toBe(before);
  });

  it('creates the file with mode 0600 inside the temp ACC_HOME and sets the export switch', () => {
    expect(rolesFilePath().startsWith(home)).toBe(true);
    setWorkspaceExport('shop', true, ['planner']);
    expect(loadRoleOverrides().data?.workspaces?.shop).toEqual({ export: { 'claude-code': true }, only: ['planner'] });
    setWorkspaceExport('shop', false, []);
    expect(loadRoleOverrides().data?.workspaces?.shop).toEqual({ export: { 'claude-code': false } });
    expect(editRolesFile(() => undefined, { dryRun: true }).changed).toBe(false);
  });
});
