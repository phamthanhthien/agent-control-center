import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Architecture diagrams of the registered workspaces, made with the vendored Archify (docs/spec-speckit-flow.md §9).
 *
 * Layout under `<ACC_HOME>/archify/repos/`:
 * - `repo-<id>.html`: the diagram of one workspace. Its nodes are the modules `archify code-analysis` found in the code.
 * - `overview.html`: one node per registered workspace. A node opens `repo-<id>.html` (Archify drilldown). Every repo diagram
 *   has `meta.parentHref` = `overview.html`, which gives it a Back button. Archify only follows `.html` files of the same
 *   folder, so all of them sit side by side here.
 * - `<id>/`: the working folder of one workspace (`analysis/`, `architecture.json`).
 *
 * Nothing is written into a workspace: Archify gets the repo path to read and `--out` points into ACC_HOME.
 */

export const OVERVIEW_FILE = 'overview.html';
export const ARCHIFY_ENV = { ARCHIFY_UPDATE_CHECK_DISABLED: '1', ARCHIFY_UPDATE_NOTICE_DISABLED: '1' } as const;

export interface ArchifyWorkspace {
  id: string;
  path: string;
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type ArchifyRunner = (args: string[], options?: { timeoutMs?: number }) => Promise<RunResult>;

/** Cache folder holding the diagrams. */
export function archifyCacheDir(home: string): string {
  return path.join(home, 'archify', 'repos');
}

export function archifyBinPath(root: string): string {
  return path.join(root, 'registry', 'tools', 'vendor', 'archify', 'bin', 'archify.mjs');
}

export function workspaceSlug(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '-');
}

export function repoDiagramFile(id: string): string {
  return `repo-${workspaceSlug(id)}.html`;
}

/** Runs the vendored Archify with the update check and notice off. Output is capped and a timeout kills the child. */
export function archifyRunner(bin: string): ArchifyRunner {
  return (args, options = {}) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...ARCHIFY_ENV }, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const keep = (current: string, chunk: Buffer): string => (current.length < 200_000 ? current + chunk.toString('utf8') : current);
      child.stdout.on('data', (chunk: Buffer) => (stdout = keep(stdout, chunk)));
      child.stderr.on('data', (chunk: Buffer) => (stderr = keep(stderr, chunk)));
      const timer = setTimeout(() => child.kill('SIGKILL'), options.timeoutMs ?? 180_000);
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ status: null, stdout, stderr: `${stderr}${error.message}` });
      });
      child.on('close', (status) => {
        clearTimeout(timer);
        resolve({ status, stdout, stderr });
      });
    });
}

/* ---------------------------------------------------------------- module graph to diagram */

interface GraphModule {
  id: string;
  label: string;
  path: string;
  files: number;
  loc: number;
}

interface GraphEdge {
  from: string;
  to: string;
  weight: number;
}

export interface ModuleGraph {
  modules: GraphModule[];
  edges: GraphEdge[];
}

export function readModuleGraph(file: string): ModuleGraph | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ModuleGraph>;
    if (!Array.isArray(raw.modules) || !Array.isArray(raw.edges)) return null;
    return { modules: raw.modules, edges: raw.edges };
  } catch {
    return null;
  }
}

export interface ArchitectureDiagram {
  schema_version: 1;
  diagram_type: 'architecture';
  meta: Record<string, unknown>;
  layout: { mode: 'auto' };
  components: Record<string, unknown>[];
  connections: Record<string, unknown>[];
}

/** Hidden folders (`.specify`, `.github`) and nested dependency folders are tooling, not part of the architecture. */
function isSourceModule(module: GraphModule): boolean {
  return !module.path.split('/').some((part) => part.startsWith('.') || part === 'node_modules');
}

/**
 * The biggest `limit` source modules by lines of code, and only the import edges Archify found between them. Nothing is
 * invented: a node is a folder with code and an arrow is an import that exists (the number is how many files import).
 */
export function moduleGraphToArchitecture(
  graph: ModuleGraph,
  options: { title: string; subtitle: string; limit: number; parentHref?: string }
): ArchitectureDiagram | null {
  const picked = graph.modules
    .filter(isSourceModule)
    .sort((a, b) => b.loc - a.loc || a.id.localeCompare(b.id))
    .slice(0, options.limit);
  if (picked.length === 0) return null;
  const ids = new Map(picked.map((module, index) => [module.id, `m${index + 1}`]));
  const components = picked.map((module) => ({
    id: ids.get(module.id),
    type: 'backend',
    label: module.label.split('/').slice(-2).join('/'),
    sublabel: `${module.files} files · ${module.loc} loc`,
    explanation: `${module.path}: ${module.files} files, ${module.loc} lines of code.`,
  }));
  const connections = graph.edges
    .filter((edge) => edge.from !== edge.to && ids.has(edge.from) && ids.has(edge.to))
    .map((edge) => ({ from: ids.get(edge.from), to: ids.get(edge.to) }));
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: options.title,
      subtitle: options.subtitle,
      locale: 'en',
      output: 'diagram.html',
      viewBox: [1200, 900],
      ...(options.parentHref ? { parentHref: options.parentHref } : {}),
    },
    layout: { mode: 'auto' },
    components,
    connections,
  };
}

/** Sizes tried in turn: a dense graph fails Archify's layout checks, a smaller one usually passes. */
export const MODULE_LIMITS = [14, 10, 8, 6, 4, 3] as const;

async function renderValidated(
  diagramFor: (limit: number) => ArchitectureDiagram | null,
  jsonFile: string,
  htmlFile: string,
  runner: ArchifyRunner
): Promise<{ ok: boolean; nodes: number; edges: number; message: string }> {
  let last = 'no source modules found';
  for (const limit of MODULE_LIMITS) {
    const diagram = diagramFor(limit);
    if (!diagram) return { ok: false, nodes: 0, edges: 0, message: last };
    writeFileSync(jsonFile, `${JSON.stringify(diagram, null, 2)}\n`);
    const checked = await runner(['validate', 'architecture', jsonFile], { timeoutMs: 60_000 });
    if (checked.status !== 0) {
      last = firstLine(checked.stdout || checked.stderr) || 'Archify rejected the diagram';
      continue;
    }
    const rendered = await runner(['render', 'architecture', jsonFile, htmlFile], { timeoutMs: 60_000 });
    if (rendered.status === 0 && existsSync(htmlFile)) return { ok: true, nodes: diagram.components.length, edges: diagram.connections.length, message: 'ok' };
    last = firstLine(rendered.stderr || rendered.stdout) || 'Archify could not render the diagram';
  }
  return { ok: false, nodes: 0, edges: 0, message: last };
}

function firstLine(text: string): string {
  return (
    text
      .split('\n')
      .find((line) => line.trim())
      ?.trim()
      .slice(0, 300) ?? ''
  );
}

/* ---------------------------------------------------------------- dependencies between workspaces */

export interface RepoDependency {
  from: string;
  to: string;
  /** Package names of `to` that `from` depends on. */
  via: string[];
}

function readJson(file: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function packageFiles(root: string): string[] {
  const files = [path.join(root, 'package.json')];
  for (const group of ['apps', 'packages']) {
    const dir = path.join(/*turbopackIgnore: true*/ root, group);
    try {
      for (const entry of readdirSync(/*turbopackIgnore: true*/ dir, { withFileTypes: true }))
        if (entry.isDirectory()) files.push(path.join(dir, entry.name, 'package.json'));
    } catch {
      // No such group folder.
    }
  }
  return files.filter((file) => existsSync(/*turbopackIgnore: true*/ file));
}

/**
 * An edge A to B exists only when a package.json of A (root, `apps/*`, `packages/*`) lists a package that a package.json of B
 * publishes, and A and B are different registered workspaces. Same company, similar names or a shared scope are not evidence.
 */
export function findRepoDependencies(workspaces: ArchifyWorkspace[]): RepoDependency[] {
  const provided = new Map<string, string>();
  const needs = new Map<string, Set<string>>();
  for (const workspace of workspaces) {
    const wanted = new Set<string>();
    for (const file of packageFiles(workspace.path)) {
      const json = readJson(file);
      if (!json) continue;
      if (typeof json.name === 'string' && !provided.has(json.name)) provided.set(json.name, workspace.id);
      for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const group = json[field];
        if (group && typeof group === 'object') for (const name of Object.keys(group)) wanted.add(name);
      }
    }
    needs.set(workspace.id, wanted);
  }
  const found = new Map<string, RepoDependency>();
  for (const [from, names] of needs) {
    for (const name of names) {
      const owner = provided.get(name);
      if (!owner || owner === from) continue;
      const key = `${from}>${owner}`;
      const edge = found.get(key) ?? { from, to: owner, via: [] };
      edge.via.push(name);
      found.set(key, edge);
    }
  }
  return [...found.values()].map((edge) => ({ ...edge, via: edge.via.sort() })).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/* ---------------------------------------------------------------- building */

export interface RepoBuildResult {
  id: string;
  ok: boolean;
  file: string | null;
  nodes: number;
  edges: number;
  message: string;
}

/** Analyse one workspace and render its diagram. The working files go to `<cache>/<id>/`, the HTML to `<cache>/repo-<id>.html`. */
export async function buildRepoDiagram(workspace: ArchifyWorkspace, options: { cacheDir: string; runner: ArchifyRunner }): Promise<RepoBuildResult> {
  const fail = (message: string): RepoBuildResult => ({ id: workspace.id, ok: false, file: null, nodes: 0, edges: 0, message });
  if (!existsSync(workspace.path)) return fail('The workspace folder does not exist');
  const work = path.join(options.cacheDir, workspaceSlug(workspace.id));
  mkdirSync(work, { recursive: true });
  const prepared = await options.runner(['code-analysis', 'prepare', workspace.path, '--out', work], { timeoutMs: 180_000 });
  if (prepared.status !== 0) return fail(firstLine(prepared.stderr || prepared.stdout) || 'Archify could not analyse the code');
  const graph = readModuleGraph(path.join(work, 'analysis', 'module-graph.json'));
  if (!graph) return fail('The analysis has no module graph');
  const file = repoDiagramFile(workspace.id);
  const rendered = await renderValidated(
    (limit) =>
      moduleGraphToArchitecture(graph, {
        title: workspace.id,
        subtitle: `Source modules (up to ${limit}, biggest first) and the imports between them, read from the code`,
        limit,
        parentHref: OVERVIEW_FILE,
      }),
    path.join(work, 'architecture.json'),
    path.join(options.cacheDir, file),
    options.runner
  );
  return rendered.ok ? { id: workspace.id, ok: true, file, nodes: rendered.nodes, edges: rendered.edges, message: 'ok' } : fail(rendered.message);
}

/** The overview: one node per registered workspace, drilldown to its diagram when there is one, an edge only with evidence. */
export function overviewDiagram(
  workspaces: ArchifyWorkspace[],
  built: Map<string, RepoBuildResult>,
  dependencies: RepoDependency[]
): ArchitectureDiagram | null {
  if (workspaces.length === 0) return null;
  const ids = new Map(workspaces.map((workspace, index) => [workspace.id, `w${index + 1}`]));
  const components = workspaces.map((workspace) => {
    const result = built.get(workspace.id);
    const diagram = result?.ok && result.file ? result.file : null;
    return {
      id: ids.get(workspace.id),
      type: 'backend',
      label: workspace.id,
      sublabel: diagram ? `${result?.nodes} modules` : 'no diagram yet',
      explanation: diagram
        ? `Registered workspace ${workspace.id}. Click to open its architecture diagram.`
        : `Registered workspace ${workspace.id}. ${result?.message ?? 'Its diagram has not been built.'}`,
      ...(diagram ? { drilldowns: [{ href: diagram, label: `${workspace.id} architecture`, diagram_type: 'architecture' }] } : {}),
    };
  });
  const connections = dependencies
    .filter((edge) => ids.has(edge.from) && ids.has(edge.to))
    .map((edge) => ({ from: ids.get(edge.from), to: ids.get(edge.to), label: edge.via.slice(0, 2).join(', ') }));
  return {
    schema_version: 1,
    diagram_type: 'architecture',
    meta: {
      title: 'Registered workspaces',
      subtitle:
        connections.length > 0
          ? 'Arrows are package.json dependencies between registered workspaces'
          : 'Click a workspace to open its architecture. No registered workspace depends on another.',
      locale: 'en',
      output: OVERVIEW_FILE,
      viewBox: [1200, 700],
    },
    layout: { mode: 'auto' },
    components,
    connections,
  };
}

export interface ArchifyBuildResult {
  cacheDir: string;
  repos: RepoBuildResult[];
  overview: { ok: boolean; message: string };
  dependencies: RepoDependency[];
}

/**
 * Builds the diagram of every given workspace (or `only`), then the overview of all of them. A repo that already has a diagram
 * and is not rebuilt keeps it and stays linked from the overview.
 */
export async function buildArchify(
  workspaces: ArchifyWorkspace[],
  options: { home: string; runner: ArchifyRunner; only?: string[] }
): Promise<ArchifyBuildResult> {
  const cacheDir = archifyCacheDir(options.home);
  mkdirSync(cacheDir, { recursive: true });
  const repos: RepoBuildResult[] = [];
  for (const workspace of workspaces) {
    if (options.only && !options.only.includes(workspace.id)) continue;
    repos.push(await buildRepoDiagram(workspace, { cacheDir, runner: options.runner }));
  }
  const built = new Map(repos.map((repo) => [repo.id, repo]));
  for (const workspace of workspaces) {
    if (built.has(workspace.id)) continue;
    const file = repoDiagramFile(workspace.id);
    if (existsSync(path.join(cacheDir, file)))
      built.set(workspace.id, { id: workspace.id, ok: true, file, nodes: existingNodeCount(cacheDir, workspace.id), edges: 0, message: 'kept' });
  }
  const dependencies = findRepoDependencies(workspaces);
  const diagram = overviewDiagram(workspaces, built, dependencies);
  if (!diagram) return { cacheDir, repos, overview: { ok: false, message: 'No registered workspace' }, dependencies };
  const work = path.join(cacheDir, '_overview');
  mkdirSync(work, { recursive: true });
  const jsonFile = path.join(work, 'overview.json');
  writeFileSync(jsonFile, `${JSON.stringify(diagram, null, 2)}\n`);
  const checked = await options.runner(['validate', 'architecture', jsonFile], { timeoutMs: 60_000 });
  if (checked.status !== 0)
    return { cacheDir, repos, overview: { ok: false, message: firstLine(checked.stdout || checked.stderr) || 'Archify rejected the overview' }, dependencies };
  const rendered = await options.runner(['render', 'architecture', jsonFile, path.join(cacheDir, OVERVIEW_FILE)], { timeoutMs: 60_000 });
  const ok = rendered.status === 0 && existsSync(path.join(cacheDir, OVERVIEW_FILE));
  return {
    cacheDir,
    repos,
    overview: { ok, message: ok ? 'ok' : firstLine(rendered.stderr || rendered.stdout) || 'Archify could not render the overview' },
    dependencies,
  };
}

function existingNodeCount(cacheDir: string, id: string): number {
  try {
    const json = JSON.parse(readFileSync(path.join(cacheDir, workspaceSlug(id), 'architecture.json'), 'utf8')) as { components?: unknown[] };
    return json.components?.length ?? 0;
  } catch {
    return 0;
  }
}

/* ---------------------------------------------------------------- reading the cache */

export interface ArchifyEntry {
  id: string;
  file: string;
  /** ISO time the diagram was built, or null when there is none. */
  builtAt: string | null;
}

export interface ArchifyListing {
  overview: { file: string; builtAt: string } | null;
  repos: ArchifyEntry[];
}

export function listArchify(home: string, workspaces: ArchifyWorkspace[]): ArchifyListing {
  const dir = archifyCacheDir(home);
  const stamp = (file: string): string | null => {
    try {
      return statSync(path.join(dir, file)).mtime.toISOString();
    } catch {
      return null;
    }
  };
  const overviewAt = stamp(OVERVIEW_FILE);
  return {
    overview: overviewAt ? { file: OVERVIEW_FILE, builtAt: overviewAt } : null,
    repos: workspaces.map((workspace) => ({ id: workspace.id, file: repoDiagramFile(workspace.id), builtAt: stamp(repoDiagramFile(workspace.id)) })),
  };
}

const SERVED_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*\.html$/;

/**
 * The file to serve for a request name, or null. Only a plain `.html` name at the top of the cache folder is served: no
 * separators, no dots in front, no folders. This is what keeps the iframe route from reading anything else.
 */
export function resolveArchifyFile(home: string, name: string): string | null {
  if (!SERVED_NAME.test(name)) return null;
  const file = path.join(archifyCacheDir(home), name);
  try {
    if (!statSync(file).isFile()) return null;
    // A symlink inside the cache must not lead out of it.
    const real = realpathSync(file);
    return real.startsWith(`${realpathSync(archifyCacheDir(home))}${path.sep}`) ? file : null;
  } catch {
    return null;
  }
}
