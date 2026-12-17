/** Query keys of the Library. Every key starts with the domain, so `invalidateQueries({ queryKey: libraryKeys.all })` hits all of them. */
export const libraryKeys = {
  all: ['library'] as const,
  /** The rule and skill switches: `limit` 0 reads the rules only, otherwise one slice of the skills. */
  switches: () => [...libraryKeys.all, 'switches'] as const,
  switchPage: (offset: number, limit: number) => [...libraryKeys.switches(), offset, limit] as const,
  switchAll: () => [...libraryKeys.switches(), 'all'] as const,
  rule: (id: string) => [...libraryKeys.all, 'rule', id] as const,
  skill: (name: string) => [...libraryKeys.all, 'skill', name] as const,
  prompts: () => [...libraryKeys.all, 'prompts'] as const,
  agents: () => [...libraryKeys.all, 'agents'] as const,
  tools: () => [...libraryKeys.all, 'tools'] as const,
  mcp: () => [...libraryKeys.all, 'mcp'] as const,
  installed: () => [...libraryKeys.all, 'installed'] as const,
  trash: () => [...libraryKeys.all, 'trash'] as const,
  versions: () => [...libraryKeys.all, 'versions'] as const,
};
