/* Force-directed layout for the memory graph. Pure and deterministic (a fixed seed), so the picture does not jump between renders. */

export interface LayoutNode {
  id: string;
  /** Nodes of the same group start near each other (the repo). */
  group?: string | null;
}

export interface LayoutLink {
  src: string;
  dst: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  width: number;
  height: number;
  iterations?: number;
  /** Space kept free at the left and right edge, for labels. */
  padX?: number;
}

function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) value = Math.imul(value ^ text.charCodeAt(index), 16777619);
  return value >>> 0;
}

/**
 * Positions for the nodes inside `width` x `height`. Groups start on a ring so repos separate; links pull, nodes push, and a weak
 * pull to the group centre keeps a repo together. The work is capped (fewer rounds for large graphs).
 */
export function layoutGraph(nodes: LayoutNode[], links: LayoutLink[], options: LayoutOptions): Map<string, Point> {
  const { width, height } = options;
  const padX = options.padX ?? 40;
  const count = nodes.length;
  const out = new Map<string, Point>();
  if (count === 0) return out;
  const random = seeded(hash(nodes.map((node) => node.id).join('|')));
  const groups = [...new Set(nodes.map((node) => node.group ?? ''))].sort();
  const centre = new Map<string, Point>();
  const ring = Math.min(width, height) * 0.22;
  groups.forEach((group, index) => {
    const angle = (index / groups.length) * Math.PI * 2;
    centre.set(
      group,
      groups.length === 1 ? { x: width / 2, y: height / 2 } : { x: width / 2 + Math.cos(angle) * ring, y: height / 2 + Math.sin(angle) * ring }
    );
  });
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  const vx = new Float64Array(count);
  const vy = new Float64Array(count);
  const index = new Map<string, number>();
  nodes.forEach((node, at) => {
    index.set(node.id, at);
    const home = centre.get(node.group ?? '')!;
    x[at] = home.x + (random() - 0.5) * 120;
    y[at] = home.y + (random() - 0.5) * 120;
  });
  const edges = links
    .map((link) => [index.get(link.src), index.get(link.dst)] as const)
    .filter((pair): pair is readonly [number, number] => pair[0] !== undefined && pair[1] !== undefined && pair[0] !== pair[1]);
  const rounds = options.iterations ?? (count > 500 ? 70 : count > 250 ? 110 : 170);
  const spread = Math.sqrt((width * height) / count);
  const rest = spread * 0.6;
  for (let round = 0; round < rounds; round += 1) {
    const heat = 1 - round / rounds;
    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        let dx = x[a]! - x[b]!;
        let dy = y[a]! - y[b]!;
        let d2 = dx * dx + dy * dy;
        if (d2 > spread * spread * 9) continue;
        if (d2 < 0.01) {
          dx = random() - 0.5;
          dy = random() - 0.5;
          d2 = dx * dx + dy * dy + 0.01;
        }
        const force = (spread * spread * 0.12) / d2;
        vx[a] = vx[a]! + dx * force;
        vy[a] = vy[a]! + dy * force;
        vx[b] = vx[b]! - dx * force;
        vy[b] = vy[b]! - dy * force;
      }
    }
    for (const [a, b] of edges) {
      const dx = x[b]! - x[a]!;
      const dy = y[b]! - y[a]!;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const pull = (d - rest) * 0.06;
      vx[a] = vx[a]! + (dx / d) * pull;
      vy[a] = vy[a]! + (dy / d) * pull;
      vx[b] = vx[b]! - (dx / d) * pull;
      vy[b] = vy[b]! - (dy / d) * pull;
    }
    for (let a = 0; a < count; a += 1) {
      const home = centre.get(nodes[a]!.group ?? '')!;
      vx[a] = vx[a]! + (home.x - x[a]!) * 0.03;
      vy[a] = vy[a]! + (home.y - y[a]!) * 0.03;
      const speed = Math.sqrt(vx[a]! * vx[a]! + vy[a]! * vy[a]!);
      const limit = 24 * heat + 1;
      const scale = speed > limit ? limit / speed : 1;
      x[a] = Math.min(width - padX, Math.max(padX, x[a]! + vx[a]! * scale));
      y[a] = Math.min(height - 40, Math.max(40, y[a]! + vy[a]! * scale));
      vx[a] = vx[a]! * 0.55;
      vy[a] = vy[a]! * 0.55;
    }
  }
  nodes.forEach((node, at) => out.set(node.id, { x: x[at]!, y: y[at]! }));
  return out;
}
