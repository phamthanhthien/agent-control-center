import type { ReactNode } from 'react';
import { AppLink } from '@/components/common/AppLink';
import { R } from '@/components/common/Redact';

/** Comma-separated, redactable links to workspaces. */
export function RepoList({ ids }: { ids: string[] }) {
  return (
    <>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 ? ', ' : ''}
          <AppLink href={`/workspaces/${encodeURIComponent(id)}`} className="font-medium hover:underline">
            <R kind="repo">{id}</R>
          </AppLink>
        </span>
      ))}
    </>
  );
}

/** A bold, redactable workspace name for a `{ws}` placeholder. */
export function RepoName({ id }: { id: string }): ReactNode {
  return (
    <b>
      <R kind="repo">{id}</R>
    </b>
  );
}
