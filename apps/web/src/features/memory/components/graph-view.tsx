'use client';

import { useMemo, useRef, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Icon } from '@/components/common/icon';
import { layoutGraph } from '@/features/memory/lib/graph-layout';

/*
 * A small node-link picture, drawn as SVG. It knows nothing about memory: give it nodes (with a kind), links (with a kind) and the
 * styles per kind. Kinds differ by shape as well as colour. Drag to pan, buttons to zoom, click a node to select it.
 */

export type GraphShape = 'square' | 'diamond' | 'circle' | 'triangle' | 'ring' | 'hexagon';

export interface GraphKindStyle {
  shape: GraphShape;
  /** CSS colour, usually a theme token such as `var(--chart-2)`. */
  color: string;
  size?: number;
}

export interface GraphLinkStyle {
  dashed?: boolean;
  color?: string;
  width?: number;
}

export interface GraphViewNode {
  id: string;
  kind: string;
  label: string;
  group?: string | null;
  /** Bigger when more is attached to it. */
  weight?: number;
  /** Draw the label without hover or selection. */
  alwaysLabel?: boolean;
  /** Drawn with a halo when the node can be opened (drill-down). */
  open?: boolean;
}

export interface GraphViewLink {
  src: string;
  dst: string;
  kind: string;
}

const W = 1000;
const H = 620;

function Glyph({ shape, size, color, selected }: { shape: GraphShape; size: number; color: string; selected: boolean }) {
  const common = {
    fill: shape === 'ring' ? 'var(--card)' : color,
    stroke: selected ? 'var(--foreground)' : color,
    strokeWidth: selected ? 2.5 : shape === 'ring' ? 2 : 1,
  };
  const r = size;
  if (shape === 'square') return <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={2} {...common} />;
  if (shape === 'diamond') return <polygon points={`0,${-r * 1.25} ${r * 1.25},0 0,${r * 1.25} ${-r * 1.25},0`} {...common} />;
  if (shape === 'hexagon')
    return (
      <polygon
        points={`${-r * 1.2},0 ${-r * 0.6},${-r * 1.05} ${r * 0.6},${-r * 1.05} ${r * 1.2},0 ${r * 0.6},${r * 1.05} ${-r * 0.6},${r * 1.05}`}
        {...common}
      />
    );
  if (shape === 'triangle') return <polygon points={`0,${-r * 1.2} ${r * 1.15},${r} ${-r * 1.15},${r}`} {...common} />;
  return <circle r={r} {...common} />;
}

export function GraphView({
  nodes,
  links,
  kinds,
  linkKinds,
  selectedId,
  onSelect,
  label,
  showLabels = true,
}: {
  nodes: GraphViewNode[];
  links: GraphViewLink[];
  kinds: Record<string, GraphKindStyle>;
  linkKinds?: Record<string, GraphLinkStyle>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Accessible name of the picture. */
  label: string;
  showLabels?: boolean;
}) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const positions = useMemo(
    () =>
      layoutGraph(
        nodes.map((node) => ({ id: node.id, group: node.group })),
        links,
        { width: W, height: H, padX: 110 }
      ),
    [nodes, links]
  );
  const neighbours = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const link of links) {
      (map.get(link.src) ?? map.set(link.src, new Set()).get(link.src)!).add(link.dst);
      (map.get(link.dst) ?? map.set(link.dst, new Set()).get(link.dst)!).add(link.src);
    }
    return map;
  }, [links]);
  const focus = selectedId ?? hover;
  const near = focus ? neighbours.get(focus) : undefined;
  const dim = (id: string): boolean => Boolean(focus) && id !== focus && !near?.has(id);
  const box = { w: W / zoom, h: H / zoom };
  const view = `${W / 2 - box.w / 2 - pan.x} ${H / 2 - box.h / 2 - pan.y} ${box.w} ${box.h}`;

  return (
    <div className="relative overflow-hidden rounded-md border bg-card">
      <div className="absolute top-2 right-2 z-10 flex gap-1">
        <Button type="button" variant="secondary" size="compact" aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(4, value * 1.3))}>
          <Icon n="plus" />
        </Button>
        <Button type="button" variant="secondary" size="compact" aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(0.5, value / 1.3))}>
          <Icon n="minus" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="compact"
          aria-label="Reset view"
          onClick={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
        >
          <Icon n="refresh" />
        </Button>
      </div>
      <svg
        role="img"
        aria-label={label}
        viewBox={view}
        className="block h-[34rem] w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={(event) => {
          drag.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y, moved: false };
          (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
          const dx = ((event.clientX - start.x) / rect.width) * box.w;
          const dy = ((event.clientY - start.y) / rect.height) * box.h;
          if (Math.abs(dx) + Math.abs(dy) > 3) start.moved = true;
          if (start.moved) setPan({ x: start.px + dx, y: start.py + dy });
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          drag.current = null;
          if (start && !start.moved && event.target === event.currentTarget) onSelect(null);
        }}
      >
        <g>
          {links.map((link, index) => {
            const a = positions.get(link.src);
            const b = positions.get(link.dst);
            if (!a || !b) return null;
            const style = linkKinds?.[link.kind];
            const lit = focus !== null && (link.src === focus || link.dst === focus);
            return (
              <line
                key={index}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={style?.color ?? 'var(--border)'}
                strokeWidth={(style?.width ?? 1) * (lit ? 2 : 1)}
                strokeDasharray={style?.dashed ? '5 4' : undefined}
                opacity={focus && !lit ? 0.12 : 0.75}
              />
            );
          })}
        </g>
        <g>
          {nodes.map((node) => {
            const at = positions.get(node.id);
            if (!at) return null;
            const style = kinds[node.kind] ?? { shape: 'circle' as const, color: 'var(--muted-foreground)' };
            const size = (style.size ?? 6) + Math.min(5, Math.sqrt(node.weight ?? 0));
            const selected = node.id === selectedId;
            return (
              <g
                key={node.id}
                transform={`translate(${at.x} ${at.y})`}
                opacity={dim(node.id) ? 0.2 : 1}
                className="cursor-pointer"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onSelect(node.id)}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(null)}
              >
                <title>{node.label}</title>
                {node.open ? <circle r={size + 5} fill="none" stroke={style.color} strokeWidth={1} strokeDasharray="2 3" opacity={0.7} /> : null}
                <Glyph shape={style.shape} size={size} color={style.color} selected={selected} />
                {showLabels && (node.alwaysLabel || selected || node.id === hover) ? (
                  <text y={size + 12} textAnchor="middle" className="fill-foreground text-[11px]" paintOrder="stroke" stroke="var(--card)" strokeWidth={3}>
                    {node.label.length > 40 ? `${node.label.slice(0, 39)}…` : node.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}

export function GraphLegend({ kinds, labels }: { kinds: Record<string, GraphKindStyle>; labels: Record<string, string> }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
      {Object.entries(kinds).map(([kind, style]) => (
        <li key={kind} className="inline-flex items-center gap-1.5">
          <svg width="16" height="16" viewBox="-9 -9 18 18" aria-hidden="true">
            <Glyph shape={style.shape} size={5} color={style.color} selected={false} />
          </svg>
          {labels[kind] ?? kind}
        </li>
      ))}
    </ul>
  );
}
