/* The status line of an agent in the picker. Pure, so each case has a test. */

export type AgentStatus = 'joined' | 'not_joined' | 'not_installed' | 'off';

export function agentStatus(input: { off?: boolean; problem: string | null; joined: boolean }): AgentStatus {
  if (input.off) return 'off';
  if (input.joined) return 'joined';
  if (input.problem) return 'not_installed';
  return 'not_joined';
}
