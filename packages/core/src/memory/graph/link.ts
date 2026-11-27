import type { GraphEdge, RepoGraph } from './types.js';

function majorOf(version: unknown): string | null {
  if (typeof version !== 'string' || !version) return null;
  const match = /^(\d+)/.exec(version.replace(/^[\^~>=<\s]+/, ''));
  return match?.[1] ?? null;
}

/**
 * Cross-repo edges when repos share scoped/internal packages or the same major notable libs.
 */
export function linkRepos(graphs: RepoGraph[]): GraphEdge[] {
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  const push = (edge: GraphEdge) => {
    const key = `${edge.kind}:${edge.src}:${edge.dst}`;
    const rev = `${edge.kind}:${edge.dst}:${edge.src}`;
    if (seen.has(key) || seen.has(rev)) return;
    seen.add(key);
    edges.push(edge);
  };

  for (let i = 0; i < graphs.length; i += 1) {
    for (let j = i + 1; j < graphs.length; j += 1) {
      const left = graphs[i]!;
      const right = graphs[j]!;

      const leftPkgs = left.entities.filter((e) => e.kind === 'package');
      const rightPkgs = right.entities.filter((e) => e.kind === 'package');
      for (const lp of leftPkgs) {
        for (const rp of rightPkgs) {
          if (lp.name !== rp.name) continue;
          if (!lp.name.startsWith('@') && !lp.meta?.internal && !rp.meta?.internal) continue;
          push({ src: lp.id, dst: rp.id, kind: 'shares_package' });
        }
      }

      const leftLibs = left.entities.filter((e) => e.kind === 'lib');
      const rightLibs = right.entities.filter((e) => e.kind === 'lib');
      for (const ll of leftLibs) {
        for (const rl of rightLibs) {
          if (ll.name !== rl.name) continue;
          const lm = majorOf(ll.meta?.version);
          const rm = majorOf(rl.meta?.version);
          if (lm && rm && lm !== rm) continue;
          push({ src: ll.id, dst: rl.id, kind: 'shares_lib' });
        }
      }
    }
  }

  return edges.sort((a, b) => `${a.kind}:${a.src}:${a.dst}`.localeCompare(`${b.kind}:${b.src}:${b.dst}`));
}
