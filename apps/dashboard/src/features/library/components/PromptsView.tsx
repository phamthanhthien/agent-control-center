import { AppLink as Link } from '@/components/common/AppLink';
import { useMemo, useState, type ReactNode } from 'react';
import { Tag } from '@/components/ui/tag';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { SoonButton } from '@/components/common/SoonButton';
import { Icon } from '@/components/common/Icon';
import type { PromptsData, TargetKey } from '@/services/api/types';
import { Avatar, TARGET_META } from './Parts';
import { SourceSelect } from './SourceSelect';
import { inSource, SOURCE_ALL } from '../lib/source';

const COMMANDS: { id: TargetKey; cmd: (p: string) => string }[] = [
  { id: 'cursor', cmd: (p) => `/acc/${p}` },
  { id: 'kiro', cmd: (p) => `@acc ${p}` },
  { id: 'claude-code', cmd: (p) => `/mcp__acc__${p}` },
];

/** One argument of the prompt; the API only knows the names, the other columns are the defaults every argument has. */
type ArgRow = { name: string };

const ARG_COLUMNS: DataTableColumnDef<ArgRow>[] = [
  {
    id: 'name',
    accessorFn: (a) => a.name,
    header: ({ column }) => <DataTableColumnHeader column={column}>Name</DataTableColumnHeader>,
    cell: ({ row }) => row.original.name,
    meta: { cellClassName: 'mono' },
  },
  { id: 'type', enableSorting: false, header: 'Type', cell: () => 'string', meta: { cellClassName: 'text-xs' } },
  {
    id: 'required',
    enableSorting: false,
    header: 'Required',
    cell: () => <span className="text-xs text-muted-foreground">optional</span>,
  },
  { id: 'default', enableSorting: false, header: 'Default', cell: () => 'â€”', meta: { cellClassName: 'mono text-xs text-muted-foreground' } },
];

/** One agent that can call the prompt: a slash command, or (Codex) a note on how to reach it. */
interface ExposedRow {
  id: TargetKey;
  label: string;
  command: ReactNode;
  /** The command is a literal command line (mono) rather than a sentence. */
  literal: boolean;
}

const EXPOSED_COLUMNS: DataTableColumnDef<ExposedRow>[] = [
  {
    id: 'agent',
    enableSorting: false,
    header: 'Agent',
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2">
        <Avatar id={row.original.id} />
        {row.original.label}
      </span>
    ),
  },
  {
    id: 'command',
    enableSorting: false,
    header: 'Slash command',
    cell: ({ row }) => <span className={row.original.literal ? 'mono' : 'text-muted-foreground'}>{row.original.command}</span>,
    meta: { cellClassName: 'text-xs' },
  },
  {
    id: 'status',
    enableSorting: false,
    header: 'Status',
    cell: () => (
      <StatusBadge kind="synced">
        <Icon n="check" />
        Available
      </StatusBadge>
    ),
  },
];

export function PromptsView({ data }: { data: PromptsData }) {
  const [q, setQ] = useState('');
  const [source, setSource] = useState(SOURCE_ALL);
  const [sel, setSel] = useState(data.prompts[0]?.id ?? '');
  const query = q.toLowerCase();
  const list = data.prompts.filter((p) => inSource(p.path, source) && (p.id.includes(query) || p.title.toLowerCase().includes(query)));
  const p = data.prompts.find((x) => x.id === sel) ?? data.prompts[0];
  const pid = p?.id;
  // TanStack rows are objects; the API gives the argument names as strings.
  const args = useMemo<ArgRow[]>(() => (p?.args ?? []).map((name) => ({ name })), [p?.args]);
  const exposed = useMemo<ExposedRow[]>(() => {
    if (pid === undefined) return [];
    const on = (id: TargetKey) => data.enabled.includes(id);
    const rows: ExposedRow[] = COMMANDS.filter((c) => on(c.id)).map((c) => ({ id: c.id, label: TARGET_META[c.id].label, command: c.cmd(pid), literal: true }));
    if (on('codex'))
      rows.push({
        id: 'codex',
        label: 'Codex',
        command: (
          <>
            No MCP prompt support. Use tool <span className="mono">acc.get_prompt</span>
          </>
        ),
        literal: false,
      });
    return rows;
  }, [data.enabled, pid]);
  return (
    <div data-page="prompts" className="-m-6 flex h-[calc(100vh-3.25rem)]">
      <SectionMotion as="section" index={0} className="flex w-[380px] shrink-0 flex-col border-r" aria-label="Prompt list">
        <div className="space-y-2 border-b p-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-semibold">Prompts</h1>
            <SoonButton hint="Coming later: create prompts as files in registry/prompts/">
              <Icon n="plus" />
              New prompt<Tag className="ml-1">Coming later</Tag>
            </SoonButton>
          </div>
          <p className="text-xs text-muted-foreground">
            {data.prompts.length} files in <span className="mono">registry/prompts/</span>. Each one is exposed to agents as an MCP prompt.
          </p>
          <Input className="w-full" placeholder="Filter by name or tagâ€¦" aria-label="Filter prompts" value={q} onChange={(e) => setQ(e.target.value)} />
          <SourceSelect paths={data.prompts.map((p) => p.path)} value={source} onChange={setSource} />
        </div>
        <div className="flex-1 overflow-auto" role="listbox" aria-label="Prompts">
          {list.map((x) => (
            <a
              key={x.id}
              href="#"
              role="option"
              aria-selected={x.id === p?.id}
              onClick={(e) => {
                e.preventDefault();
                setSel(x.id);
              }}
              className={`block border-l-2 ${x.id === p?.id ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-accent/40'} px-3 py-2.5`}
            >
              <b className="mono text-[13px]">{x.id}</b>
              <p className="mt-0.5 text-xs text-muted-foreground">{x.description}</p>
              <div className="mt-1.5 flex items-center gap-1.5">
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">0 runs</span>
              </div>
            </a>
          ))}
        </div>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">{data.prompts.length} prompts</p>
      </SectionMotion>

      <SectionMotion as="section" index={1} className="min-w-0 flex-1 overflow-auto" aria-label="Prompt detail">
        <div className="mx-auto max-w-4xl space-y-4 p-6">
          {p ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="mono text-xs text-muted-foreground">{p.path}</p>
                  <h2 className="mono mt-1 text-xl font-semibold">{p.id}</h2>
                  <p className="mt-1 text-[13px] text-muted-foreground">{p.description}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <SoonButton hint="Coming later: prompt authoring in the UI">
                    <Icon n="file" />
                    Edit prompt<Tag className="ml-1">Coming later</Tag>
                  </SoonButton>
                  <Button variant="default" render={<Link href="/console" />} nativeButton={false}>
                    <Icon n="play" />
                    Run in console
                  </Button>
                </div>
              </div>
              <Card size="flat" render={<section />}>
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <h3 className="text-[15px] font-semibold">Preview</h3>
                  <span className="text-xs text-muted-foreground">
                    Arguments appear as <span className="mono">{'{{name}}'}</span>
                  </span>
                </div>
                <pre className="mono p-4 text-[12.5px] leading-5 whitespace-pre-wrap">{p.body}</pre>
              </Card>
              <Card size="flat" render={<section />} className="overflow-hidden">
                <div className="border-b px-4 py-3">
                  <h3 className="text-[15px] font-semibold">Arguments</h3>
                </div>
                {p.args.length ? (
                  <DataTable layout="auto" density="compact" columns={ARG_COLUMNS} data={args} getRowId={(a) => a.name} />
                ) : (
                  <p className="px-4 py-3 text-[13px] text-muted-foreground">No arguments.</p>
                )}
              </Card>
              <Card size="flat" render={<section />} className="overflow-hidden">
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <h3 className="text-[15px] font-semibold">Exposed as MCP prompt</h3>
                  <span className="mono text-xs text-muted-foreground">server: acc Â· prompts/list</span>
                </div>
                <DataTable layout="auto" density="compact" columns={EXPOSED_COLUMNS} data={exposed} getRowId={(row) => row.id} />
                <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                  Command names are examples. Each agent decides how MCP prompts are shown; verify when building the adapter.
                </p>
              </Card>
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">
              No prompts yet. Add files under <span className="mono">registry/prompts/</span>.
            </p>
          )}
        </div>
      </SectionMotion>
    </div>
  );
}
