'use client';

import { createContext, useContext, useMemo } from 'react';
import { TARGET_IDS, enabledAgentIds, onlyEnabled, pickerAgents } from '@/lib/agents';

/** The adapters that are switched on. `null` outside the shell (the loading fallback): then every adapter counts as on. */
const EnabledTargetsContext = createContext<readonly string[] | null>(null);

export function EnabledAgentsProvider({ targets, children }: { targets: readonly string[] | undefined; children: React.ReactNode }) {
  return <EnabledTargetsContext.Provider value={targets ?? null}>{children}</EnabledTargetsContext.Provider>;
}

export interface EnabledAgents {
  /** The enabled AI tools (adapters without `agents-md`) in listing order. */
  ids: readonly string[];
  /** The enabled adapters, `agents-md` included, in listing order. */
  targets: readonly string[];
  /** True for an AI tool that is on. */
  has(id: string | null | undefined): boolean;
  /** True for an adapter that is on. */
  hasTarget(id: string | null | undefined): boolean;
  /** Items of an enabled AI tool only (an item of no tool is kept). */
  only<T>(items: readonly T[], pick: (item: T) => string | null | undefined): T[];
  /** Items of an enabled adapter only. */
  onlyTargets<T>(items: readonly T[], pick: (item: T) => string | null | undefined): T[];
  /** Options of a picker or filter of AI tools: the enabled ones, plus the one already selected. */
  picker(selected?: string | null): string[];
}

/** The one hook every screen uses to ask which AI tools and adapters to show. */
export function useEnabledAgents(): EnabledAgents {
  const targets = useContext(EnabledTargetsContext) ?? (TARGET_IDS as readonly string[]);
  return useMemo(() => {
    const ids = enabledAgentIds(targets);
    return {
      ids,
      targets,
      has: (id) => (id ? ids.includes(id) : false),
      hasTarget: (id) => (id ? targets.includes(id) : false),
      only: (items, pick) => onlyEnabled(items, ids, pick),
      onlyTargets: (items, pick) => onlyEnabled(items, targets, pick),
      picker: (selected) => pickerAgents(ids, selected),
    };
  }, [targets]);
}
