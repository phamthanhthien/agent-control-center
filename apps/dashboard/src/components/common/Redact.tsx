import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { usePrefs } from '@/hooks/usePrefs';

type Names = { mask: (s: string) => string };

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REPO_MASK = 'repo-•••';
const MACHINE_MASK = 'machine-•••';

function build(workspaces: string[], machines: string[]): Names {
  const pairs = [...workspaces.map((n) => [n, REPO_MASK] as const), ...machines.map((n) => [n, MACHINE_MASK] as const)]
    .filter(([n]) => n.length > 2)
    .sort((a, b) => b[0].length - a[0].length);
  const map = new Map(pairs);
  const re = pairs.length ? new RegExp(pairs.map(([n]) => escape(n)).join('|'), 'g') : null;
  return { mask: (s) => (re ? s.replace(re, (m) => map.get(m) ?? m) : s) };
}

const NamesContext = createContext<Names>(build([], []));

/** Registered workspace and machine names, so <R> masks exactly the names this machine has. */
export function RedactNamesProvider({ workspaces, machines, children }: { workspaces: string[]; machines: string[]; children: ReactNode }) {
  const value = useMemo(() => build(workspaces, machines), [workspaces, machines]);
  return <NamesContext.Provider value={value}>{children}</NamesContext.Provider>;
}

/** Text that may hold a workspace or machine name; masked when "Redact names" is on (apps/web `R`). */
export function R({ children, kind }: { children: string; kind?: 'repo' | 'machine' }) {
  const { redact } = usePrefs();
  const names = useContext(NamesContext);
  if (!redact) return <>{children}</>;
  if (kind) return <>{kind === 'repo' ? REPO_MASK : MACHINE_MASK}</>;
  return <>{names.mask(children)}</>;
}
