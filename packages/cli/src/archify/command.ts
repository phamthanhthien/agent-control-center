import { resolveAccRoot, accHome } from '../commands/engine.js';
import { listWorkspaces } from '../hooks/hooks.js';
import { archifyBinPath, archifyRunner, buildArchify, type ArchifyBuildResult } from './build.js';

export const ARCHIFY_USAGE = 'Usage: acc archify build [--workspace <id>]';

/** Builds the diagrams of the registered workspaces (or the ones in `only`) and the overview, in `<ACC_HOME>/archify/repos/`. */
export async function runArchifyBuild(only?: string[]): Promise<ArchifyBuildResult> {
  const workspaces = (await listWorkspaces()).map((workspace) => ({ id: workspace.id, path: workspace.path }));
  const unknown = (only ?? []).filter((id) => !workspaces.some((workspace) => workspace.id === id));
  if (unknown.length > 0) throw new Error(`Unknown workspace: ${unknown.join(', ')}`);
  return buildArchify(workspaces, {
    home: accHome(),
    runner: archifyRunner(archifyBinPath(resolveAccRoot(process.cwd()))),
    ...(only && only.length > 0 ? { only } : {}),
  });
}

export function formatArchifyBuild(result: ArchifyBuildResult): string {
  const lines = result.repos.map((repo) =>
    repo.ok ? `ok      ${repo.id}: ${repo.nodes} modules, ${repo.edges} imports` : `failed  ${repo.id}: ${repo.message}`
  );
  lines.push(result.overview.ok ? 'ok      overview' : `failed  overview: ${result.overview.message}`);
  lines.push(
    `dependencies between workspaces: ${result.dependencies.length === 0 ? 'none found' : result.dependencies.map((edge) => `${edge.from} -> ${edge.to}`).join(', ')}`
  );
  lines.push(`cache ${result.cacheDir}`);
  return `${lines.join('\n')}\n`;
}

export async function archifyCommand(args: string[]): Promise<string> {
  const [sub, ...rest] = args;
  if (sub !== 'build') throw new Error(ARCHIFY_USAGE);
  const index = rest.indexOf('--workspace');
  const only = index >= 0 && rest[index + 1] ? [rest[index + 1] as string] : undefined;
  return formatArchifyBuild(await runArchifyBuild(only));
}
