'use client';

import { usePrefs } from '@/lib/prefs';

/* shell.js NAME_RE: repo names (example-*, except the example-repo preset) and machine names (my-machine-01 …). */
const NAME_RE = /\b(example-(?!fe\b)[a-z0-9]+(?:-[a-z0-9]+)*)|\b(thien-(?:mac|win|linux)-\d+)/g;

export function maskText(s: string) {
  return s.replace(NAME_RE, (_m, repo: string | undefined) => (repo ? 'repo-•••' : 'machine-•••'));
}

/** Text that may contain a workspace, repo or machine name. Masked when "Redact names" is on (shell.js redactApply). */
export function R({ children, kind }: { children: string; kind?: 'repo' | 'machine' }) {
  const [{ redact }] = usePrefs();
  if (!redact) return <>{children}</>;
  if (kind) return <>{kind === 'repo' ? 'repo-•••' : 'machine-•••'}</>;
  return <>{maskText(children)}</>;
}
