import { createContext, useContext, useMemo } from 'react';
import { usePrefsState } from '@/hooks/usePrefs';

type Names = { mask: (s: string) => string };

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function build(workspaces: string[], machines: string[]): Names {
  const pairs = [...workspaces.map((n) => [n, 'repo-•••'] as const), ...machines.map((n) => [n, 'machine-•••'] as const)]
    .filter(([n]) => n.length > 2)
    .sort((a, b) => b[0].length - a[0].length);
  const map = new Map(pairs);
  const re = pairs.length ? new RegExp(pairs.map(([n]) => escape(n)).join('|'), 'g') : null;
  return { mask: (s) => (re ? s.replace(re, (m) => map.get(m) ?? m) : s) };
}

const NamesContext = createContext<Names>(build([], []));

/** Registered workspace and machine names (from acc.db), so <R> masks exactly the names this machine has. */
export function RedactNamesProvider({ workspaces, machines, children }: { workspaces: string[]; machines: string[]; children: React.ReactNode }) {
  const value = useMemo(() => build(workspaces, machines), [workspaces, machines]);
  return <NamesContext.Provider value={value}>{children}</NamesContext.Provider>;
}

/** Mask names in a string (for attributes such as title or aria-label). Returns the input when redact is off. */
export function useRedact() {
  const [{ redact }] = usePrefsState();
  const names = useContext(NamesContext);
  return (s: string) => (redact ? names.mask(s) : s);
}

/**
 * Text that may contain a workspace, repo or machine name (shell.js redactApply). Masked when "Redact names" is on.
 * Reads prefs through useSyncExternalStore, so the server HTML and the hydration pass match; masking applies after.
 */
export function R({ children, kind }: { children: string; kind?: 'repo' | 'machine' }) {
  const [{ redact }] = usePrefsState();
  const names = useContext(NamesContext);
  if (!redact) return <>{children}</>;
  if (kind) return <>{kind === 'repo' ? 'repo-•••' : 'machine-•••'}</>;
  return <>{names.mask(children)}</>;
}
