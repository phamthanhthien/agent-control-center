import type { ProjectProfileAuto, RepoGraph } from './types.js';
import { PROFILE_MAX_BYTES } from './types.js';

export interface BuildProfileOptions {
  relatedRepos?: string[];
}

/**
 * Auto profile from a scanned graph (stack, monorepo, scripts). Related repos are optional
 * (usually derived via `linkRepos` by the caller).
 */
export function buildProfile(graph: RepoGraph, options: BuildProfileOptions = {}): ProjectProfileAuto {
  const libs = graph.entities
    .filter((e) => e.kind === 'lib')
    .map((e) => {
      const raw = typeof e.meta?.version === 'string' ? e.meta.version.trim() : '';
      return { name: e.name, version: raw || undefined };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // Prefer unique by name; keep first (sorted) version.
  const stack: ProjectProfileAuto['stack'] = [];
  const seen = new Set<string>();
  for (const lib of libs) {
    if (seen.has(lib.name)) continue;
    seen.add(lib.name);
    stack.push(lib);
  }

  const packages = graph.entities
    .filter((e) => e.kind === 'package')
    .map((e) => e.name)
    .sort();

  const repo = graph.entities.find((e) => e.kind === 'repo');
  const tool = typeof repo?.meta?.monorepoTool === 'string' ? repo.meta.monorepoTool : null;
  const monorepo = packages.length > 1 || tool ? { tool, packages } : null;

  const scripts: ProjectProfileAuto['scripts'] = {};
  const rootScripts = (repo?.meta?.scripts ?? {}) as Record<string, string>;
  for (const key of ['build', 'test', 'lint', 'dev'] as const) {
    if (typeof rootScripts[key] === 'string') scripts[key] = rootScripts[key];
  }
  if (!scripts.build && !scripts.test && !scripts.lint && !scripts.dev) {
    for (const pkg of graph.entities.filter((e) => e.kind === 'package')) {
      const s = (pkg.meta?.scripts ?? {}) as Record<string, string>;
      for (const key of ['build', 'test', 'lint', 'dev'] as const) {
        if (!scripts[key] && typeof s[key] === 'string') scripts[key] = s[key];
      }
    }
  }

  const relatedRepos = [...new Set(options.relatedRepos ?? [])].filter((r) => r && r !== graph.workspace).sort();

  return { workspace: graph.workspace, stack, monorepo, scripts, relatedRepos };
}

interface ProfileLine {
  priority: number;
  text: string;
}

/**
 * Vietnamese-neutral terse text ≤ 500 UTF-8 bytes. Truncates lowest-priority lines first.
 * Deterministic for the same inputs.
 */
export function renderProfile(auto: ProjectProfileAuto, conventions: string[] = []): string {
  const lines: ProfileLine[] = [];

  const stackParts = auto.stack.slice(0, 8).map((s) => (s.version ? `${s.name}@${s.version}` : s.name));
  if (stackParts.length) lines.push({ priority: 100, text: `stack: ${stackParts.join(', ')}` });

  if (auto.monorepo) {
    const tool = auto.monorepo.tool ?? 'workspaces';
    const pkgs = auto.monorepo.packages.slice(0, 12).join(', ');
    lines.push({ priority: 90, text: `mono(${tool}): ${pkgs}` });
  }

  const scriptParts = (['build', 'test', 'lint', 'dev'] as const).filter((k) => auto.scripts[k]).map((k) => `${k}=${auto.scripts[k]}`);
  if (scriptParts.length) lines.push({ priority: 80, text: `cmds: ${scriptParts.join(' | ')}` });

  if (auto.relatedRepos.length) {
    lines.push({ priority: 70, text: `related: ${auto.relatedRepos.join(', ')}` });
  }

  const sortedConventions = [...conventions]
    .map((c) => c.trim())
    .filter(Boolean)
    .sort();
  for (let i = 0; i < sortedConventions.length; i += 1) {
    lines.push({ priority: 50 - i, text: `conv: ${sortedConventions[i]}` });
  }

  // Keep higher priority; drop from the end of the sorted-by-priority-ascending list when over budget.
  const ordered = [...lines].sort((a, b) => b.priority - a.priority || a.text.localeCompare(b.text));
  const kept: string[] = [];
  for (const line of ordered) {
    const candidate = [...kept, line.text].join('\n');
    if (Buffer.byteLength(candidate, 'utf8') > PROFILE_MAX_BYTES) continue;
    kept.push(line.text);
  }

  // Re-emit in priority order for stable output.
  const keptSet = new Set(kept);
  return ordered
    .filter((l) => keptSet.has(l.text))
    .map((l) => l.text)
    .join('\n');
}
