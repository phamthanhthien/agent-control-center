/** Query keys of the Handoff data: threads, switches and the cards of a repo or a session. */
export const handoffsKeys = {
  all: ['handoffs'] as const,
  threads: () => [...handoffsKeys.all, 'threads'] as const,
  switches: () => [...handoffsKeys.all, 'switches'] as const,
  repo: (id: string) => [...handoffsKeys.all, 'repo', id] as const,
  session: (workspace: string, session: string) => [...handoffsKeys.all, 'session', workspace, session] as const,
};
