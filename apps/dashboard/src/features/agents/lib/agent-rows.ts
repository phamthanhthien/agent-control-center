import type { AcpAgentOption, AcpParticipant } from '@acc/server-client/browser';
import { agentStatus, type AgentStatus } from './agent-status';

export interface AgentRow {
  id: string;
  label: string;
  status: AgentStatus;
  /** The model the agent answers with, when known (only an agent that took part has one). */
  model: string | null;
  /** Why it cannot start, shown as a tooltip. */
  problem: string | null;
}

/** The rows of the composer's agent picker: agents that can start, the ones that took part, and the ones switched off. */
export function agentRows(agents: AcpAgentOption[], offAgents: AcpAgentOption[], participants: AcpParticipant[]): AgentRow[] {
  const taken = new Map(participants.map((p) => [p.agent, p]));
  const rows: AgentRow[] = [...agents, ...offAgents].map((a) => {
    const p = taken.get(a.id);
    return {
      id: a.id,
      label: a.label,
      status: agentStatus({ off: a.off, problem: a.problem, joined: Boolean(p) }),
      model: p?.model ?? null,
      problem: a.problem,
    };
  });
  // An agent that took part but is not in the lists any more (its tool was removed) stays visible.
  for (const p of participants)
    if (!rows.some((r) => r.id === p.agent)) rows.push({ id: p.agent, label: p.label, status: 'joined', model: p.model, problem: null });
  return rows;
}
