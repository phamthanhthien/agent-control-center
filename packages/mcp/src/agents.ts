import { workspaceDelivery } from './gateway/delivery.js';
import { agentForTarget } from '@acc/acp/agents';
import {
  claudeAgentName,
  claudeExportOn,
  exportedRoles,
  loadActiveTeam,
  loadRegistry,
  loadRoleOverrides,
  resolveRoles,
  type ResolvedRole,
  type RoleType,
} from '@acc/core';

/*
 * Agents for `find_agent` and `get_agent` (docs/design/tool-gateway.md §3.4). An "agent" here is a role preset:
 * `registry/agents/*.md` with the machine, team and workspace layers of `roles.yaml` applied (`resolveRoles`). It is not
 * an agent CLI such as `kiro` or `claude`; `start_session` takes those.
 */

/** Roles an agent can ask for: every enabled role, plus the names `acc sync` writes as Claude Code agent files. */
export interface ServedRoles {
  roles: ResolvedRole[];
  /** Role names written to `.claude/agents/` in this workspace. Empty when the workspace did not opt in. */
  exported: Set<string>;
}

export function servedRoles(root: string, workspaceId: string | undefined): ServedRoles {
  const load = loadRoleOverrides();
  const team = loadActiveTeam(load.data, workspaceId);
  const resolved = resolveRoles(loadRegistry(root).agents, load.data, workspaceId, team.team);
  const roles = resolved.roles.filter((role) => role.enabled);
  const exported =
    workspaceId !== undefined && claudeExportOn(load.data, workspaceId)
      ? new Set(exportedRoles(roles, load.data, workspaceId).map((role) => role.name))
      : new Set<string>();
  const delivery = workspaceDelivery(workspaceId);
  for (const id of exported) if (delivery({ kind: 'agent', id }) === 'gateway') exported.delete(id);
  return { roles, exported };
}

export interface AgentCard {
  id: string;
  roleType: RoleType;
  description: string;
  /** The role's instructions (the markdown body). */
  body: string;
  model: ResolvedRole['model'];
  effort: ResolvedRole['effort'];
  tools: string[];
  readonly: boolean;
  /** How to use it from here: the native subagent name when the caller has one, else a `start_session` template. */
  use: { native?: string; startSession?: { agent: string; readonly: boolean; promptPrefix: string } };
}

/** `start_session` agent id for the calling tool (`claude-code` runs as `claude`). An unknown caller gets `claude`. */
function startAgentOf(tool: string | undefined): string {
  return (tool ? agentForTarget(tool) : undefined) ?? 'claude';
}

/**
 * The card of one role. `tool` is the calling agent's tool id (`claude-code`, `kiro`, ...). A role that `acc sync` wrote as a
 * Claude Code agent file is native for Claude Code only; every other caller hands the work to a child session.
 */
export function agentCard(served: ServedRoles, id: string, tool: string | undefined): AgentCard | { error: string } {
  const role = served.roles.find((item) => item.name === id);
  if (!role) return { error: `unknown agent ${id}` };
  const native = tool === 'claude-code' && served.exported.has(role.name);
  return {
    id: role.name,
    roleType: role.roleType,
    description: role.description,
    body: role.body.trim(),
    model: role.model,
    effort: role.effort,
    tools: [...role.tools],
    readonly: role.readOnly,
    use: native
      ? { native: claudeAgentName(role) }
      : { startSession: { agent: startAgentOf(tool), readonly: role.readOnly, promptPrefix: role.body.trim() || role.description } },
  };
}
