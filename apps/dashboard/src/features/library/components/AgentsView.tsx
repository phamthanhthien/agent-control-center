import { useQuery } from '@tanstack/react-query';
import type { TeamPreview } from '@acc/server-client/browser';
import { api, unwrap } from '@/services/api/client';
import { AppLink as Link } from '@/components/common/AppLink';
import { useState } from 'react';
import { Tag } from '@/components/ui/tag';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { SoonButton } from '@/components/common/SoonButton';
import { Icon } from '@/components/common/Icon';
import type { AgentsData, TargetKey } from '@/services/api/types';
import { Avatar, TARGET_META } from './Parts';

type Support = 'yes' | 'no' | 'partial';
type SupportRow = { id: TargetKey; sub: Support; output: string; mapped: string };
type AgentRow = AgentsData['agents'][number];

const SUPPORT: SupportRow[] = [
  { id: 'cursor', sub: 'no', output: 'â€”', mapped: 'Profile text is added to the bootstrap rule as a role description' },
  { id: 'kiro', sub: 'yes', output: '.kiro/agents/<name>.json', mapped: 'name, prompt, tools, model hint' },
  { id: 'agents-md', sub: 'partial', output: 'AGENTS.md (roles section)', mapped: 'One line per role, no tool limits' },
  { id: 'claude-code', sub: 'yes', output: '.claude/agents/<name>.md', mapped: 'name, description, tools, model' },
  { id: 'codex', sub: 'no', output: 'â€”', mapped: 'Falls back to the AGENTS.md roles section' },
];

/** Profiles list: static, the selected row is marked through `rowClassName`. */
const AGENT_COLUMNS: DataTableColumnDef<AgentRow>[] = [
  {
    id: 'name',
    accessorFn: (x) => x.name,
    header: ({ column }) => <DataTableColumnHeader column={column}>Name</DataTableColumnHeader>,
    cell: ({ row }) => (
      <>
        <b className="mono font-medium">{row.original.name}</b>
        <p className="text-xs text-muted-foreground">{row.original.description}</p>
      </>
    ),
  },
  {
    id: 'position',
    header: 'Position',
    accessorFn: (x) => x.position ?? '—',
  },
  {
    id: 'tools',
    enableSorting: false,
    header: 'Tools',
    cell: ({ row }) => (
      <span className="flex flex-wrap gap-1">
        {row.original.tools.map((t) => (
          <Tag key={t} className="mono">
            {t}
          </Tag>
        ))}
      </span>
    ),
  },
  {
    id: 'model',
    accessorFn: (x) => x.model ?? '',
    header: ({ column }) => <DataTableColumnHeader column={column}>Model hint</DataTableColumnHeader>,
    cell: ({ row }) => row.original.model ?? 'â€”',
    meta: { cellClassName: 'text-xs' },
  },
  {
    id: 'rendered',
    enableSorting: false,
    header: 'Rendered for',
    cell: () => <span className="text-xs text-muted-foreground">â€”</span>,
  },
];

function SupportBadge({ sub }: { sub: Support }) {
  if (sub === 'yes')
    return (
      <StatusBadge kind="synced">
        <Icon n="check" />
        Supported
      </StatusBadge>
    );
  if (sub === 'partial')
    return (
      <StatusBadge kind="drift">
        <Icon n="alert" />
        Partial
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled">
      <Icon n="minus" />
      Not supported
    </StatusBadge>
  );
}

const SUPPORT_COLUMNS: DataTableColumnDef<SupportRow>[] = [
  {
    id: 'adapter',
    accessorFn: (s) => TARGET_META[s.id].label,
    header: ({ column }) => <DataTableColumnHeader column={column}>Adapter</DataTableColumnHeader>,
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        <Avatar id={row.original.id} />
        {TARGET_META[row.original.id].label}
      </span>
    ),
  },
  { id: 'sub', enableSorting: false, header: 'Subagents', cell: ({ row }) => <SupportBadge sub={row.original.sub} /> },
  {
    id: 'output',
    enableSorting: false,
    header: 'Output',
    cell: ({ row }) => <span className={row.original.output === 'â€”' ? 'text-muted-foreground' : undefined}>{row.original.output}</span>,
    meta: { cellClassName: 'mono text-xs' },
  },
  {
    id: 'mapped',
    enableSorting: false,
    header: 'What is mapped',
    cell: ({ row }) => row.original.mapped,
    meta: { cellClassName: 'text-xs text-muted-foreground' },
  },
  {
    id: 'status',
    enableSorting: false,
    header: 'Adapter status',
    cell: () => (
      <StatusBadge kind="synced">
        <Icon n="check" />
        Enabled
      </StatusBadge>
    ),
  },
];

export function AgentsView({ data }: { data: AgentsData }) {
  const [sel, setSel] = useState(data.agents[0]?.name ?? '');
  const [selection, select] = useState<Record<string, string>>({});
  const [error, report] = useState('');
  const query = useQuery({
    queryKey: ['team', selection],
    retry: false,
    queryFn: () => unwrap<TeamPreview>(api().api.v1.library.team.$get({ query: selection })),
  });
  const preview = query.data;
  const agents = preview?.roles ?? data.agents;
  const a = agents.find((x) => x.name === sel) ?? agents[0];
  const on = (id: TargetKey) => data.enabled.includes(id);
  // An adapter that is off is not listed.
  const support = SUPPORT.filter((s) => on(s.id));
  return (
    <div data-page="agents" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0} className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Agents</h1>
          <p className="text-[13px] text-muted-foreground">
            Subagent profiles from <span className="mono">registry/agents/</span>. ACC renders each one into the format of every enabled adapter. To turn
            adapters on or off, use{' '}
            <Link href="/settings/ai-tools" className="text-primary hover:underline">
              Targets
            </Link>
            .
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" render={<Link href="/settings/ai-tools" />} nativeButton={false}>
            <Icon n="plug" />
            Manage adapters
          </Button>
          <SoonButton hint="Coming later: create agent profiles as files in registry/agents/">
            <Icon n="plus" />
            New agent<Tag className="ml-1">Coming later</Tag>
          </SoonButton>
        </div>
      </SectionMotion>
      {preview ? (
        <Card className="space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-4">
            <label>
              Workspace{' '}
              <select value={preview.workspace} onChange={(e) => select({ workspace: e.target.value })}>
                {preview.workspaces.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
            <label>
              Team{' '}
              <select value={preview.selected ?? ''} onChange={(e) => select({ workspace: preview.workspace, team: e.target.value })}>
                {!preview.active && <option value="">Registry defaults</option>}
                {preview.teams.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </label>
            {preview.selected && preview.active !== preview.selected && (
              <Button
                onClick={async () => {
                  try {
                    await unwrap(
                      api().api.v1.library.team.$post(undefined, {
                        init: {
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ workspace: preview.workspace, team: preview.selected, digest: preview.digest }),
                        },
                      })
                    );
                    report('');
                    select({ workspace: preview.workspace });
                    await query.refetch();
                  } catch {
                    report('Team changed or could not be saved. Review the preview again.');
                    void query.refetch();
                  }
                }}
              >
                Apply team
              </Button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          {preview.selected !== preview.active &&
            preview.roles.map((r) => (
              <details key={r.name}>
                <summary>
                  {r.name} · {r.position}
                </summary>
                <pre className="whitespace-pre-wrap">{r.body}</pre>
              </details>
            ))}
          <div className="grid gap-2 sm:grid-cols-2">
            {preview.roles
              .find((r) => r.name === a?.name)
              ?.models.map((m) => (
                <div key={m.tool}>
                  {m.tool} · <code>{m.model}</code>
                  {m.warning && <p className="text-xs text-drift">{m.warning}</p>}
                </div>
              ))}
          </div>
        </Card>
      ) : query.isError && selection.workspace ? (
        <button onClick={() => select({})}>Preview unavailable. Reset selection</button>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <SectionMotion index={1} className="min-w-0">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-list">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <h2 id="h-list" className="text-[15px] font-semibold">
                Profiles
              </h2>
              <span className="text-xs text-muted-foreground">{agents.length} agents</span>
            </div>
            <DataTable
              layout="auto"
              columns={AGENT_COLUMNS}
              data={agents}
              getRowId={(x) => x.name}
              onRowClick={(x) => setSel(x.name)}
              rowClassName={(x) => (x.name === a?.name ? 'bg-accent/60' : 'hover:bg-accent/50')}
              rowProps={(x) => ({
                tabIndex: 0,
                'aria-selected': x.name === a?.name,
                // Keyboard parity with the click: Enter or Space picks the profile.
                onKeyDown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSel(x.name);
                  }
                },
              })}
              empty={
                <>
                  No agent profiles yet. Add files under <span className="mono">registry/agents/</span>.
                </>
              }
            />
          </Card>
        </SectionMotion>

        <SectionMotion index={2} className="min-w-0">
          <Card size="flat" render={<section />} aria-labelledby="h-det">
            {a ? (
              <>
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <h2 id="h-det" className="text-[15px] font-semibold">
                    Profile: <span className="mono">{a.name}</span>
                  </h2>
                  <Tag className="mono">{a.path}</Tag>
                </div>
                <div className="space-y-4 p-4 text-[13px]">
                  <div>
                    <p className="lbl mb-1.5">Description</p>
                    <p>{a.description}</p>
                  </div>
                  <div>
                    <p className="lbl mb-1.5">Tools</p>
                    <div className="flex flex-wrap gap-1">
                      {a.tools.map((t) => (
                        <Tag key={t} className="mono">
                          {t}
                        </Tag>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="lbl mb-1.5">Model hint</p>
                    <p>
                      {a.model ?? 'â€”'} <span className="text-xs text-muted-foreground">(a hint; each agent maps it to its own model)</span>
                    </p>
                  </div>
                  <div>
                    <p className="lbl mb-1.5">Prompt</p>
                    <pre className="mono rounded-md border bg-muted p-3 text-xs leading-5 whitespace-pre-wrap">{a.body}</pre>
                  </div>
                  <div>
                    <p className="lbl mb-1.5">Rendered files</p>
                    <ul className="space-y-1 text-xs">
                      <li className="text-muted-foreground">No adapter writes agent profiles yet.</li>
                    </ul>
                  </div>
                </div>
              </>
            ) : (
              <p className="p-4 text-[13px] text-muted-foreground">No agent selected.</p>
            )}
          </Card>
        </SectionMotion>
      </div>

      <SectionMotion index={3}>
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-sup">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-sup" className="text-[15px] font-semibold">
              Support per adapter
            </h2>
            <Link href="/settings/ai-tools" className="text-xs text-primary hover:underline">
              Targets
            </Link>
          </div>
          <DataTable layout="auto" columns={SUPPORT_COLUMNS} data={support} getRowId={(s) => s.id} rowClassName="hover:bg-accent/50" />
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            Output formats come from each adapter&apos;s capability flags (<span className="mono">agents</span> in the Targets cards).
          </p>
        </Card>
      </SectionMotion>
    </div>
  );
}
