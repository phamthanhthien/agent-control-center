import type { AcpPage } from '@acc/server-client/browser';

/** The agent the form starts with: the flow's own agent when it can start, else the first one that can, else the first listed. */
export function initialChatAgent(agents: Pick<AcpPage['agents'][number], 'id' | 'problem'>[], defaultAgent: string | null): string {
  const startable = agents.filter((agent) => !agent.problem);
  return defaultAgent && startable.some((agent) => agent.id === defaultAgent) ? defaultAgent : (startable[0]?.id ?? agents[0]?.id ?? '');
}

/** The first prompt of a chat: the spec context, then the reader's text (or the default question). */
export function firstPrompt(context: string, text: string, fallback: string): string {
  return `${context}\n\n${text.trim() || fallback}`;
}
