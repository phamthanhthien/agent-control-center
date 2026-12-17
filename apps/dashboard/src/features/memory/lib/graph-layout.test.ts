import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graph-layout';

const nodes = Array.from({ length: 30 }, (_, index) => ({ id: `n${index}`, group: index < 15 ? 'a' : 'b' }));
const links = nodes.slice(1).map((node, index) => ({ src: node.id, dst: `n${Math.floor(index / 2)}` }));

describe('layoutGraph', () => {
  it('is deterministic and keeps every node inside the canvas', () => {
    const first = layoutGraph(nodes, links, { width: 800, height: 500 });
    const second = layoutGraph(nodes, links, { width: 800, height: 500 });
    expect([...first]).toEqual([...second]);
    expect(first.size).toBe(30);
    for (const point of first.values()) {
      expect(point.x).toBeGreaterThanOrEqual(40);
      expect(point.x).toBeLessThanOrEqual(760);
      expect(point.y).toBeGreaterThanOrEqual(40);
      expect(point.y).toBeLessThanOrEqual(460);
    }
  });

  it('keeps nodes apart, separates the two groups and ignores links to unknown nodes', () => {
    const map = layoutGraph(nodes, [...links, { src: 'n0', dst: 'ghost' }], { width: 800, height: 500 });
    const points = [...map.values()];
    let closest = Infinity;
    for (let a = 0; a < points.length; a += 1)
      for (let b = a + 1; b < points.length; b += 1) closest = Math.min(closest, Math.hypot(points[a]!.x - points[b]!.x, points[a]!.y - points[b]!.y));
    expect(closest).toBeGreaterThan(2);
    const mean = (group: string) => {
      const picked = nodes.filter((node) => node.group === group).map((node) => map.get(node.id)!);
      return { x: picked.reduce((sum, p) => sum + p.x, 0) / picked.length, y: picked.reduce((sum, p) => sum + p.y, 0) / picked.length };
    };
    expect(Math.hypot(mean('a').x - mean('b').x, mean('a').y - mean('b').y)).toBeGreaterThan(80);
  });

  it('handles an empty graph and a single node', () => {
    expect(layoutGraph([], [], { width: 100, height: 100 }).size).toBe(0);
    expect(layoutGraph([{ id: 'x' }], [], { width: 100, height: 100 }).get('x')).toBeDefined();
  });
});
