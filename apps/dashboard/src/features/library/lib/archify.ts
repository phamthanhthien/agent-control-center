import type { ArchifyPage } from '@acc/server-client/browser';

/** The diagram the page shows: the workspace named by `?repo=` when it is registered, otherwise the overview. */
export function selectedDiagram(data: Pick<ArchifyPage, 'repos'>, repo: string | undefined): string {
  return repo && data.repos.some((item) => item.id === repo) ? repo : 'overview';
}

/** The built file of the selected diagram, or null while it has not been built. */
export function diagramFile(data: Pick<ArchifyPage, 'overview' | 'repos'>, selected: string): string | null {
  if (selected === 'overview') return data.overview?.file ?? null;
  return data.repos.find((repo) => repo.id === selected && repo.builtAt)?.file ?? null;
}
