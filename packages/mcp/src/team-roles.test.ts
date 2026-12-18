import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_TIERS } from '@acc/core';
import { callerPosition, formatMayStartError, loadTeamRoleContext, resolveStartRole, roleToolForAgent, startableRoles } from './team-roles.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe('team role helpers', () => {
  it('maps agent CLI ids to role tools', () => {
    expect(roleToolForAgent('claude')).toBe('claude-code');
    expect(roleToolForAgent('kiro')).toBe('kiro');
    expect(roleToolForAgent('cursor')).toBe('cursor');
    expect(roleToolForAgent('codex')).toBe('codex');
    expect(roleToolForAgent('hermes')).toBe('acp');
  });

  it('treats a main session with no position as chief when team mode is on', () => {
    expect(callerPosition(null, true)).toBe('chief');
    expect(callerPosition(undefined, false)).toBeNull();
    expect(callerPosition('director', true)).toBe('director');
  });

  it('lists only roles the caller may start', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-team-roles-'));
    homes.push(home);
    const { roles } = loadTeamRoleContext(ROOT, undefined, { ACC_HOME: home });
    const asDirector = startableRoles(roles, 'director');
    expect(asDirector.every((role) => role.position === 'specialist')).toBe(true);
    expect(startableRoles(roles, 'specialist')).toEqual([]);
    const chief = roles.find((role) => role.name === 'chief')!;
    expect(formatMayStartError('director', chief, asDirector)).toMatch(/director may start specialist/i);
    expect(formatMayStartError('director', chief, asDirector)).toContain('Roles you can start:');
  });

  it('forces read-only and resolves a model for a role', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-team-roles-'));
    homes.push(home);
    const { roles, tiers } = loadTeamRoleContext(ROOT, undefined, { ACC_HOME: home });
    const resolved = resolveStartRole({
      roleId: 'chief',
      agent: 'claude',
      prompt: 'plan it',
      readonly: false,
      roles,
      tiers: { ...DEFAULT_TIERS, ...tiers },
      caller: null,
      teamModeOn: false,
    });
    expect(resolved).toMatchObject({ readonly: true, model: 'opus' });
    if ('error' in resolved) throw new Error(resolved.error);
    expect(resolved.prompt).toContain('plan it');
    expect(resolved.prompt.length).toBeGreaterThan('plan it'.length);
  });

  it('refuses a director starting a director', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-team-roles-'));
    homes.push(home);
    const { roles, tiers } = loadTeamRoleContext(ROOT, undefined, { ACC_HOME: home });
    expect(
      resolveStartRole({
        roleId: 'director',
        agent: 'kiro',
        prompt: 'x',
        readonly: false,
        roles,
        tiers,
        caller: 'director',
        teamModeOn: true,
      })
    ).toMatchObject({ error: expect.stringMatching(/director may start specialist/i) });
  });
});
