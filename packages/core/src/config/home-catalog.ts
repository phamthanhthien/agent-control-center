import path from 'node:path';
import { PathEscapeError, joinInside } from '../fs/safe-path.js';
import { homeLayers, machineHomes, readHomeConfig, type HomeEntry } from './home.js';
import { loadRegistry, type LoadedRegistry } from './load.js';

/*
 * The registry the Library pages list (docs/design/home-repo.md 8): the base registry with the items of every added
 * home on top. `acc sync` reads one home per repo (its manifest decides which); a page that lists everything on this
 * machine has no repo, so it shows the items of all readable homes, each with its `home:<id>/...` source path.
 */

const ownedBy =
  (homeId: string) =>
  (item: { sourcePath: string }): boolean =>
    item.sourcePath.startsWith(`home:${homeId}/`);

/** `incoming` replaces the item with the same key in `into`, or is added. A key an earlier home already claimed is left to that home. */
function overlay<T>(into: T[], incoming: T[], key: (item: T) => string, claimed: Set<string>): void {
  for (const item of incoming) {
    const name = key(item);
    if (claimed.has(name)) continue;
    claimed.add(name);
    const at = into.findIndex((existing) => key(existing) === name);
    if (at === -1) into.push(item);
    else into[at] = item;
  }
}

/**
 * `loadRegistry(root)` plus the registry items (rules, skills, prompts, role presets) of each home in `homes`. A home
 * that is missing, or whose `acc.home.yaml` is broken or has another id than the one registered, adds nothing. A locked
 * base rule stays the packaged one. When two homes hold the same id, the one added first wins. Project rules of a home
 * need a repo and are not part of this view.
 */
export function loadRegistryWithHomes(root: string, homes: HomeEntry[] = machineHomes()): LoadedRegistry {
  const registry = loadRegistry(root);
  const claimed = { rules: new Set<string>(), skills: new Set<string>(), prompts: new Set<string>(), agents: new Set<string>() };
  for (const entry of homes) {
    const config = readHomeConfig(entry.dir);
    if (!config.ok || config.config.id !== entry.id) continue;
    let layered: LoadedRegistry;
    try {
      layered = loadRegistry(homeLayers(root, entry));
    } catch {
      continue;
    }
    const mine = ownedBy(entry.id);
    overlay(registry.rules, layered.rules.filter(mine), (rule) => rule.id, claimed.rules);
    overlay(registry.skills, layered.skills.filter(mine), (skill) => skill.name, claimed.skills);
    overlay(registry.prompts, layered.prompts.filter(mine), (prompt) => prompt.id, claimed.prompts);
    overlay(registry.agents, layered.agents.filter(mine), (agent) => agent.name, claimed.agents);
  }
  registry.rules.sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id));
  registry.skills.sort((left, right) => left.name.localeCompare(right.name));
  registry.prompts.sort((left, right) => left.id.localeCompare(right.id));
  registry.agents.sort((left, right) => left.name.localeCompare(right.name));
  return registry;
}

/** The home id of a `home:<id>/<path>` source path, or null for any other path. */
export function homeOfSourcePath(sourcePath: string): string | null {
  const match = /^home:([^/]+)\//.exec(sourcePath);
  return match?.[1] ?? null;
}

/**
 * The file on disk behind a `home:<id>/<path>` source path. Null for another kind of path, a home that is not in
 * `homes`, or a path that leads out of the home folder.
 */
export function homeSourceFile(sourcePath: string, homes: HomeEntry[] = machineHomes()): string | null {
  const id = homeOfSourcePath(sourcePath);
  if (!id) return null;
  const entry = homes.find((item) => item.id === id);
  if (!entry) return null;
  try {
    return joinInside(entry.dir, sourcePath.slice(`home:${id}/`.length).split('/').join(path.sep));
  } catch (error) {
    if (error instanceof PathEscapeError) return null;
    throw error;
  }
}
