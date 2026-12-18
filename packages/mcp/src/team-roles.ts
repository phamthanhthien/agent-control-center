import {
  STARTABLE_POSITIONS,
  loadActiveTeam,
  loadRegistry,
  loadRoleOverrides,
  mergeTiers,
  resolveModel,
  resolveRoles,
  type Position,
  type ResolvedRole,
  type RoleTool,
} from '@acc/core';

/** Map an agent CLI id (`claude`, `kiro`, …) to the role-tool used for tiers and model resolution under ACP. */
export function roleToolForAgent(agent: string): RoleTool {
  if (agent === 'claude') return 'claude-code';
  if (agent === 'kiro' || agent === 'cursor' || agent === 'codex') return agent;
  return 'acp';
}

export interface TeamRoleContext {
  roles: ResolvedRole[];
  tiers: ReturnType<typeof mergeTiers>;
}

/** Roles of a workspace with the team layer applied, using ACC_HOME from the environment. */
export function loadTeamRoleContext(accRoot: string, workspaceId: string | undefined, env: NodeJS.ProcessEnv = process.env): TeamRoleContext {
  const registryAgents = loadRegistry(accRoot).agents;
  const load = loadRoleOverrides(env);
  const active = loadActiveTeam(load.data, workspaceId, env);
  const { roles } = resolveRoles(registryAgents, load.data, workspaceId, active.team);
  return { roles, tiers: mergeTiers(load.data?.tiers, active.team?.tiers) };
}

/** Caller's position for delegation: recorded position, else chief when team mode is on and there is no role yet. */
export function callerPosition(teamPosition: string | null | undefined, teamModeOn: boolean): Position | null {
  if (teamPosition === 'chief' || teamPosition === 'director' || teamPosition === 'specialist') return teamPosition;
  return teamModeOn ? 'chief' : null;
}

/** Roles the caller's position may start (enabled, with a position in STARTABLE_POSITIONS). */
export function startableRoles(roles: readonly ResolvedRole[], position: Position | null): ResolvedRole[] {
  if (!position) return [];
  const allowed = new Set(STARTABLE_POSITIONS[position]);
  return roles.filter((role) => role.enabled && role.position !== null && allowed.has(role.position));
}

export function formatMayStartError(caller: Position, role: ResolvedRole, startable: readonly ResolvedRole[]): string {
  const who = caller === 'chief' ? 'A chief' : caller === 'director' ? 'A director' : 'A specialist';
  const may = STARTABLE_POSITIONS[caller];
  const mayText = may.length === 0 ? 'nobody' : `${may.join(' or ')} roles only`;
  const list = startable.map((item) => item.name).join(', ');
  const suffix = list ? ` Roles you can start: ${list}.` : ' You cannot start any role from this position.';
  const target = role.position ?? 'no position';
  return `${who} may start ${mayText}. Role "${role.name}" is ${target}.${suffix}`;
}

export interface ResolvedStartRole {
  role: ResolvedRole;
  /** Model id to ask ACP for, when one resolves. */
  model: string | null;
  /** Final readonly flag (role read-only cannot be widened). */
  readonly: boolean;
  /** Prompt with the role body as a prefix when the body is non-empty. */
  prompt: string;
}

/** Resolve a role for start_session: refuse unknown, disabled, or position-less roles when team mode needs a position. */
export function resolveStartRole(input: {
  roleId: string;
  agent: string;
  prompt: string;
  readonly: boolean;
  roles: readonly ResolvedRole[];
  tiers: ReturnType<typeof mergeTiers>;
  caller: Position | null;
  teamModeOn: boolean;
}): ResolvedStartRole | { error: string } {
  const role = input.roles.find((item) => item.name === input.roleId) ?? null;
  if (!role) return { error: `Unknown role "${input.roleId}". Call list_team_roles to see which roles you may start.` };
  if (!role.enabled) return { error: `Role "${role.name}" is disabled.` };
  if (!role.position) {
    return {
      error: input.teamModeOn
        ? `Role "${role.name}" has no team position, so it cannot be passed to start_session while team mode is on.`
        : `Role "${role.name}" has no team position, so it cannot be used to start a child session.`,
    };
  }
  if (input.caller) {
    const allowed = STARTABLE_POSITIONS[input.caller];
    if (!allowed.includes(role.position)) {
      return { error: formatMayStartError(input.caller, role, startableRoles(input.roles, input.caller)) };
    }
  }
  const tool = roleToolForAgent(input.agent);
  const resolved = resolveModel(role.model, tool, input.tiers);
  const body = role.body.trim();
  const prompt = body ? `${body}\n\n${input.prompt}` : input.prompt;
  const readonly = role.readOnly ? true : input.readonly;
  return { role, model: resolved.value, readonly, prompt };
}

/** Shape of one entry in list_team_roles. */
export function describeTeamRole(
  role: ResolvedRole,
  agent: string | undefined,
  tiers: ReturnType<typeof mergeTiers>
): {
  id: string;
  title: string;
  position: Position;
  model: string | null;
  effort: string;
  readOnly: boolean;
  description: string;
} {
  const tool = agent ? roleToolForAgent(agent) : 'acp';
  const model = resolveModel(role.model, tool, tiers).value;
  return {
    id: role.name,
    title: role.title,
    position: role.position as Position,
    model,
    effort: role.effort,
    readOnly: role.readOnly,
    description: role.description,
  };
}
