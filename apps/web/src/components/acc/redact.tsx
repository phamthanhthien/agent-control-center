'use client';

import { createContext, useContext, useMemo } from 'react';
import { usePrefs } from '@/lib/prefs';

/* shell.js NAME_RE: repo names (example-*, except the example-repo preset) and machine names (my-machine-01 …). */
const NAME_RE = /\b(example-(?!fe\b)[a-z0-9]+(?:-[a-z0-9]+)*)|\b(thien-(?:mac|win|linux)-\d+)/g;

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
  return {
    mask: (s) => {
      const out = re ? s.replace(re, (m) => map.get(m) ?? m) : s;
      return out.replace(NAME_RE, (_m, repo: string | undefined) => (repo ? 'repo-•••' : 'machine-•••'));
    },
  };
}

const NamesContext = createContext<Names>(build([], []));

/** Registered workspace and machine names (from acc.db), so <R> can mask real names, not only the mockup samples. */
export function RedactNamesProvider({ workspaces, machines, children }: { workspaces: string[]; machines: string[]; children: React.ReactNode }) {
  const value = useMemo(() => build(workspaces, machines), [workspaces, machines]);
  return <NamesContext.Provider value={value}>{children}</NamesContext.Provider>;
}

/** Mask names in a string (for attributes such as title or aria-label). Returns the input when redact is off. */
export function useRedact() {
  const [{ redact }] = usePrefs();
  const names = useContext(NamesContext);
  return (s: string) => (redact ? names.mask(s) : s);
}

export function maskText(s: string) {
  return s.replace(NAME_RE, (_m, repo: string | undefined) => (repo ? 'repo-•••' : 'machine-•••'));
}

/**
 * Text that may contain a workspace, repo or machine name (shell.js redactApply). Masked when "Redact names" is on.
 * Reads prefs through useSyncExternalStore, so the server HTML and the hydration pass match; masking applies after.
 */
export function R({ children, kind }: { children: string; kind?: 'repo' | 'machine' }) {
  const [{ redact }] = usePrefs();
  const names = useContext(NamesContext);
  if (!redact) return <>{children}</>;
  if (kind) return <>{kind === 'repo' ? 'repo-•••' : 'machine-•••'}</>;
  return <>{names.mask(children)}</>;
}
