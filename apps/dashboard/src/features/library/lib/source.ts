/*
 * Where a Library item comes from (docs/design/home-repo.md 8). A rule, skill, prompt or role preset read from a home repo
 * has the source path `home:<home id>/<path inside the home>`; everything else is the registry (packaged, a clone of the
 * registry or the machine's own library folder).
 */

/** The filter value that shows every source. */
export const SOURCE_ALL = 'all';
/** The filter value for items that are not from a home. */
export const SOURCE_REGISTRY = 'registry';

const HOME_PATH = /^home:([^/]+)\//;

/** The home id of a `home:<id>/...` source path, or null. */
export function homeIdOf(sourcePath: string): string | null {
  return HOME_PATH.exec(sourcePath)?.[1] ?? null;
}

/** `home:<id>` for an item of a home, `registry` for any other. This is also the value of the filter option. */
export function sourceOf(sourcePath: string): string {
  const id = homeIdOf(sourcePath);
  return id ? `home:${id}` : SOURCE_REGISTRY;
}

/** The home ids that hold at least one of the items, sorted. */
export function homeIdsIn(sourcePaths: readonly string[]): string[] {
  return [...new Set(sourcePaths.flatMap((path) => homeIdOf(path) ?? []))].sort();
}

/** True when an item with this source path passes the filter (`all`, `registry` or `home:<id>`). */
export function inSource(sourcePath: string, filter: string): boolean {
  return filter === SOURCE_ALL || sourceOf(sourcePath) === filter;
}
