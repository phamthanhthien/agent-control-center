/** Query keys of the Agents page. The ACP stream writes `approvals` and `state` into the cache as they change. */
export const acpKeys = {
  all: ['acp'] as const,
  page: () => [...acpKeys.all, 'page'] as const,
  approvals: () => [...acpKeys.all, 'approvals'] as const,
  states: () => [...acpKeys.all, 'state'] as const,
  state: (id: string) => [...acpKeys.states(), id] as const,
  repo: (id: string) => [...acpKeys.all, 'repo', id] as const,
  models: (agent: string) => [...acpKeys.all, 'models', agent] as const,
};
