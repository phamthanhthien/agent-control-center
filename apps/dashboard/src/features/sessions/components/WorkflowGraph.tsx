import { useEffect, useRef, useState } from 'react';
import { CheckCircle, Clock, CircleDashed, CircleDot, CircleX, GitBranch, TriangleAlert } from 'lucide-react';
import type { WorkflowGraphData } from '@acc/server-client/browser';
import { api, unwrap } from '@/services/api/client';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { layoutWorkflow, type WorkflowNode } from '../lib/workflow-layout';

export function useWorkflow(id?: string) {
  const [graph, set] = useState<WorkflowGraphData>();
  useEffect(() => {
    if (!id) return;
    const session = id;
    const controller = new AbortController();
    let stream: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = 0;
    let busy = false;
    let dirty = false;
    function refresh() {
      dirty = true;
      if (busy || timer || controller.signal.aborted) return;
      timer = setTimeout(
        () => {
          timer = undefined;
          void read();
        },
        Math.max(0, last + 500 - Date.now())
      );
    }
    async function read() {
      busy = true;
      dirty = false;
      last = Date.now();
      try {
        const next = await unwrap<WorkflowGraphData>(
          api().api.v1.sessions[':id'].graph.$get({ param: { id: session } }, { init: { signal: controller.signal } })
        );
        if (controller.signal.aborted) return;
        set((old) => (old?.stamp === next.stamp ? old : next));
        if (!stream && typeof EventSource !== 'undefined') {
          // This subscription only needs tree changes, never replay the root transcript.
          stream = new EventSource('/api/v1/live/stream?since=2147483647&session=' + encodeURIComponent(next.rootId));
          stream.addEventListener('tree', refresh);
          stream.onopen = refresh;
        }
      } catch {
        /* The session may have disappeared during navigation. */
      } finally {
        busy = false;
        if (dirty) refresh();
      }
    }
    void read();
    return () => {
      controller.abort();
      stream?.close();
      clearTimeout(timer);
    };
  }, [id]);
  return id && graph?.nodes.some((n) => n.id === id) ? graph : undefined;
}
const colors = { done: 'synced', running: 'running', waiting: 'disabled', failed: 'error', next: 'disabled' };
const icons = { done: CheckCircle, running: CircleDot, waiting: Clock, failed: CircleX, next: CircleDashed };
const label = (n: WorkflowNode) => (n.state === 'waiting' ? 'Waiting for you' : n.state === 'next' ? 'Next' : n.state);
const model = (n: WorkflowNode) =>
  n.model.requested && n.model.requested !== n.model.running && n.kind !== 'queued'
    ? `requested ${n.model.requested}, running ${n.model.running ?? 'default'}`
    : (n.model.running ?? n.model.requested ?? 'default');
const href = (n: WorkflowNode) =>
  n.kind === 'gate'
    ? '/console?session=' + encodeURIComponent(n.parentId!) + '#permission-' + n.id
    : '/sessions/' + encodeURIComponent(n.kind === 'queued' ? n.parentId! : n.id);
const branchLink = (n: WorkflowNode) => '/console?session=' + encodeURIComponent(n.id) + '#changes';
const columns: DataTableColumnDef<WorkflowNode>[] = [
  {
    id: 'role',
    header: 'Role',
    cell: ({ row: { original: n } }) => (
      <a href={href(n)}>
        {n.role ?? n.agent} {n.position}
      </a>
    ),
  },
  { id: 'model', header: 'Model', accessorFn: model },
  { id: 'state', header: 'State', accessorFn: label },
  { id: 'branch', header: 'Branch', cell: ({ row: { original: n } }) => (n.branch ? <a href={branchLink(n)}>{n.branch}</a> : null) },
  {
    id: 'alerts',
    header: 'Alerts',
    cell: ({ row: { original: n } }) =>
      n.alerts.map((a) => (
        <a key={a.id} href={href(n) + '#alert-' + a.id}>
          {a.kind}{' '}
        </a>
      )),
  },
];
export function LiveWorkflow({ id }: { id: string }) {
  const graph = useWorkflow(id);
  return graph && (graph.nodes.length > 1 || graph.nodes[0]?.role) ? <WorkflowGraph nodes={graph.nodes} /> : null;
}
function short(s: string, max = 20) {
  return s.length > max ? s.slice(0, max / 2) + '…' + s.slice(-max / 2) : s;
}
export function WorkflowGraph({ nodes }: { nodes: WorkflowNode[] }) {
  const [list, toggle] = useState(false);
  const [expanded, expand] = useState(false);
  const placed = layoutWorkflow(nodes, expanded);
  const counts = new Map<string, number>();
  for (const n of nodes) counts.set(label(n), (counts.get(label(n)) ?? 0) + 1);
  const summary = 'Workflow: ' + Array.from(counts, ([k, v]) => v + ' ' + k).join(', ');
  const [spoken, say] = useState(summary);
  const latest = useRef(summary);
  useEffect(() => {
    latest.current = summary;
  }, [summary]);
  useEffect(() => {
    const t = setInterval(() => say(latest.current), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <section className="rounded-lg border bg-card p-3 text-xs">
      <div className="flex justify-between">
        <strong>Workflow</strong>
        <button type="button" className="underline" onClick={() => toggle(!list)}>
          {list ? 'View graph' : 'View as list'}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {spoken}
      </span>
      {list ? (
        <DataTable columns={columns} data={nodes} getRowId={(n) => n.id} layout="auto" />
      ) : (
        <div className="overflow-auto">
          <svg role="group" aria-label={summary} width={Math.max(...placed.map((n) => n.x + 208))} height={Math.max(...placed.map((n) => n.y + 60))}>
            {placed.map((n) =>
              n.branch && !n.folded ? <rect key={n.id} x={n.x - 8} y={n.y - 24} width={200} height={80} rx={8} fill="var(--muted)" /> : null
            )}
            {placed.map((n) => {
              const p = placed.find((a) => a.id === n.parentId);
              return p ? (
                <path
                  key={n.id}
                  d={`M${p.x + 176} ${p.y + 24} C${n.x - 20} ${p.y + 24} ${n.x - 20} ${n.y + 24} ${n.x} ${n.y + 24}`}
                  fill="none"
                  stroke={n.state === 'running' ? 'var(--running)' : 'var(--border)'}
                />
              ) : null;
            })}
            {placed.map((n, i) => {
              const Icon = icons[n.state];
              const title = n.folded ? '+' + n.folded + ' done' : (n.role ?? n.agent);
              const duration = n.startedAt ? Math.round(((n.endedAt ? Date.parse(n.endedAt) : Date.now()) - Date.parse(n.startedAt)) / 1000) + 's' : '—';
              const tip = [title, n.position, label(n), model(n), duration, 'Cost ' + (n.cost ?? '—')].join(' · ');
              const alert = n.alerts.find((a) => a.severity === 'critical') ?? n.alerts[0];
              return (
                <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
                  <a
                    href={n.folded ? '#expand' : href(n)}
                    data-node={i}
                    aria-label={tip}
                    className="group motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
                    onClick={(e) => {
                      if (n.folded) {
                        e.preventDefault();
                        expand(true);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                      e.preventDefault();
                      const index =
                        e.key === 'ArrowLeft'
                          ? placed.findIndex((p) => p.id === n.parentId)
                          : e.key === 'ArrowRight'
                            ? placed.findIndex((p) => p.parentId === n.id)
                            : i + (e.key === 'ArrowUp' ? -1 : 1);
                      e.currentTarget
                        .closest('svg')
                        ?.querySelector<SVGAElement>('[data-node="' + index + '"]')
                        ?.focus();
                    }}
                  >
                    <title>{tip}</title>
                    <rect
                      x={-3}
                      y={-3}
                      width={182}
                      height={54}
                      rx={10}
                      fill="none"
                      stroke="var(--ring)"
                      strokeWidth={2}
                      className="invisible group-focus:visible"
                    />
                    <rect
                      width={176}
                      height={48}
                      rx={8}
                      fill="var(--card)"
                      stroke={'var(--' + colors[n.state] + ')'}
                      className="group-focus:stroke-primary group-active:stroke-primary motion-safe:transition-colors motion-safe:duration-200"
                    />
                    <Icon
                      key={n.state}
                      x={7}
                      y={8}
                      size={14}
                      stroke={'var(--' + colors[n.state] + ')'}
                      className={n.state === 'running' ? 'motion-safe:animate-pulse' : ''}
                    />
                    <text x={26} y={18} fill="currentColor">
                      {short(title, 12)}
                    </text>
                    {!n.folded && (
                      <>
                        <text x={168} y={18} textAnchor="end" fontSize={10} fill="var(--muted-foreground)">
                          {n.position}
                        </text>
                        <text
                          key={n.state}
                          x={8}
                          y={37}
                          fontSize={10}
                          fill="currentColor"
                          className="font-mono motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in"
                          textLength={model(n).length > 26 ? 158 : undefined}
                          lengthAdjust="spacingAndGlyphs"
                        >
                          {n.kind === 'session' ? model(n) : label(n)}
                        </text>
                      </>
                    )}
                  </a>
                  {n.branch && !n.folded && (
                    <a href={branchLink(n)} aria-label={'Changes on ' + n.branch}>
                      <title>{n.branch}</title>
                      <GitBranch y={-19} size={13} />
                      <text x={16} y={-8} className="font-mono" fill="currentColor">
                        {short(n.branch, 12)}
                      </text>
                    </a>
                  )}
                  {alert && (
                    <a
                      aria-label={alert.kind + ' evidence'}
                      href={href(n) + '#alert-' + alert.id}
                      className={alert.severity === 'critical' ? 'text-error' : 'text-drift'}
                    >
                      <rect x={100} y={-16} width={80} height={20} rx={10} fill="var(--card)" stroke="currentColor" />
                      <TriangleAlert x={104} y={-13} size={13} />
                      <text x={120} y={-2} fill="currentColor">
                        {alert.kind}
                      </text>
                    </a>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
