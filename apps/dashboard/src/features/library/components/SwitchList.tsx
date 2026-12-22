import { AppLink as Link } from '@/components/common/AppLink';
import { useMemo, useState } from 'react';
import { Tag } from '@/components/ui/tag';
import { Button } from '@/components/ui/button';
import { FormSelect } from '@/components/common/FormSelect';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SoonButton } from '@/components/common/SoonButton';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Icon } from '@/components/common/Icon';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { useV } from '@/hooks/useT';
import { R } from '@/components/common/Redact';
import type { SwitchData, SwitchRule, SwitchSkill } from '@/services/api/types';
import { Segmented } from '@/components/common/Segmented';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Card } from '@/components/ui/card';
import {
  DecidedBy,
  GlobalSwitch,
  LockIcon,
  RepoSwitch,
  ResultChip,
  storedChoice,
  switchItemOf,
  useChoice,
  useResult,
  type SwitchItem,
} from '@/components/common/SwitchParts';
import { inSource, SOURCE_ALL } from '../lib/source';
import { SourceSelect } from './SourceSelect';

/** Library â€º Rules and Library â€º Skills: one global switch per row, filter, and a drawer with the state per repo. */

type Filter = 'all' | 'on' | 'off' | 'over';
/** Where an item comes from: the registry (global), or one project (its own rules, Spec Kit skills). */
type Scope = 'all' | 'global' | 'project';

interface ScopeState {
  scope: Scope;
  workspace: string;
  /** Source filter: `all`, `registry` or `home:<id>` (see lib/source). */
  source: string;
}

function inScope(item: SwitchItem, { scope, workspace, source }: ScopeState): boolean {
  if (!inSource(item.sourcePath, source)) return false;
  const owned = Boolean(item.projectWorkspace) || Boolean(item.speckit);
  if (scope === 'global') return !owned;
  if (scope === 'project') return item.projectWorkspace === workspace || Boolean(item.speckit?.repos.some((repo) => repo.id === workspace));
  return true;
}

function overrideCount(item: SwitchItem): number {
  return item.workspaces.filter((w) => w.choice !== 'inherit').length;
}

function ReposCell({ item }: { item: SwitchItem }) {
  const v = useV();
  const global = useChoice(item, null);
  const ids = item.workspaces.map((w) => w.id);
  const on = ids.filter((id) => item.table[global][storedChoice(item, id)].on);
  if (item.locked) return <span className="text-muted-foreground">{v('sw_all_repos')}</span>;
  if (ids.length === 0) return <span className="text-muted-foreground">â€”</span>;
  if (on.length === ids.length) return <span className="text-muted-foreground">{v('sw_all_n_repos', { n: on.length })}</span>;
  if (on.length === 0) return <span className="text-muted-foreground">{v('sw_none')}</span>;
  return on.length <= 2 ? (
    <span className="mono text-xs">
      {on.map((id, i) => (
        <span key={id}>
          {i ? ', ' : ''}
          <R kind="repo">{id}</R>
        </span>
      ))}
    </span>
  ) : (
    <>
      <span>{v('sw_n_repos', { n: on.length })}</span> <span className="text-muted-foreground">Â· {v('sw_off_in', { n: ids.length - on.length })}</span>
    </>
  );
}

function Tags({ item, flag }: { item: SwitchItem; flag: boolean }) {
  const v = useV();
  const n = overrideCount(item);
  return (
    <>
      {flag ? <Tag>{v('sw_changed')}</Tag> : null} {n ? <Tag>{n === 1 ? v('sw_override_one') : v('sw_override_n', { n })}</Tag> : null}
    </>
  );
}

export function RulesList({ data }: { data: SwitchData }) {
  const v = useV();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [scopeState, setScopeState] = useState<ScopeState>(() => initialScope(data));
  const items = useMemo(() => data.rules.map((rule) => ({ rule, item: switchItemOf(data, rule) })), [data]);
  const groups = useMemo(() => {
    const out: { key: string; label: string; hint: string; rows: typeof items }[] = [];
    const add = (key: string, label: string, hint: string, rows: typeof items) => rows.length && out.push({ key, label, hint, rows });
    add(
      'locked',
      v('lr_g_locked'),
      v('lr_g_locked_h'),
      items.filter(({ rule }) => rule.group.kind === 'locked')
    );
    add(
      'shared',
      v('lr_g_shared'),
      v('lr_g_shared_h'),
      items.filter(({ rule }) => rule.group.kind === 'shared')
    );
    const names = [...new Set(items.flatMap(({ rule }) => (rule.group.kind === 'repo' ? [rule.group.name] : [])))].sort();
    for (const name of names)
      add(
        `repo:${name}`,
        name,
        v('lr_g_repo_h'),
        items.filter(({ rule }) => rule.group.kind === 'repo' && rule.group.name === name)
      );
    const repos = [...new Set(items.flatMap(({ rule }) => (rule.group.kind === 'workspace' ? [rule.group.id] : [])))].sort();
    for (const id of repos)
      add(
        `ws:${id}`,
        id,
        v('lr_g_ws_h'),
        items.filter(({ rule }) => rule.group.kind === 'workspace' && rule.group.id === id)
      );
    return out;
  }, [items, v]);
  // Group header rows go between the rule rows of one table; a group with no match drops out with its header.
  const rows = useMemo<RuleListRow[]>(
    () =>
      groups.flatMap((group) => {
        const shown = group.rows.filter(({ item }) => matches(item, filter, query, scopeState));
        if (shown.length === 0) return [];
        return [
          { kind: 'group' as const, key: group.key, label: group.label, hint: group.hint },
          ...shown.map((entry) => ({ kind: 'item' as const, ...entry })),
        ];
      }),
    [groups, filter, query, scopeState]
  );
  const columns = useMemo(() => ruleColumns(v), [v]);
  const detail = items.find(({ item }) => item.id === open);
  return (
    <div data-page="library-rules">
      <SectionMotion index={0} className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{v('lr_title')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{v('lr_sub')}</p>
        </div>
        <SoonButton hint={v('lr_new_hint')}>
          {v('lr_new')} <Tag>{v('lr_later')}</Tag>
        </SoonButton>
      </SectionMotion>
      <SectionMotion index={1}>
        <Toolbar
          filter={filter}
          setFilter={setFilter}
          query={query}
          setQuery={setQuery}
          scope={scopeState}
          setScope={setScopeState}
          workspaces={data.workspaces.map((w) => w.id)}
          paths={data.rules.map((rule) => rule.sourcePath)}
        />
      </SectionMotion>
      <SectionMotion index={2}>
        <Card size="flat" className="mt-4 overflow-hidden">
          <DataTable
            layout="auto"
            columns={columns}
            data={rows}
            getRowId={(row) => (row.kind === 'group' ? `group:${row.key}` : row.item.id)}
            fullRow={(row) => (row.kind === 'group' ? <GroupLabel label={row.label} hint={row.hint} /> : null)}
            onRowClick={(row) => (row.kind === 'item' ? setOpen(row.item.id) : undefined)}
            rowClassName={(row) =>
              row.kind === 'group'
                ? 'cursor-default bg-muted/40 hover:bg-muted/40 [&>td]:py-1.5'
                : `cursor-pointer hover:bg-accent/40 ${open === row.item.id ? 'bg-accent/40' : ''}`
            }
            rowProps={(row) => (row.kind === 'item' ? { 'data-row': row.item.id } : {})}
            empty={items.length === 0 ? v('lr_empty') : undefined}
          />
        </Card>
      </SectionMotion>
      {items.length > 0 && !items.some(({ item }) => matches(item, filter, query, scopeState)) ? (
        <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p>
      ) : null}
      <SwitchDetailSheet entry={detail?.rule} item={detail?.item} onClose={() => setOpen(null)} />
    </div>
  );
}

function matches(item: SwitchItem, filter: Filter, query: string, scope: ScopeState): boolean {
  if (!inScope(item, scope)) return false;
  const q = query.trim().toLowerCase();
  if (q && !`${item.id} ${item.title}`.toLowerCase().includes(q)) return false;
  const on = item.table[item.global].inherit.on;
  if (filter === 'on') return on;
  if (filter === 'off') return !on;
  if (filter === 'over') return item.global !== 'inherit' || overrideCount(item) > 0;
  return true;
}

function initialScope(data: SwitchData): ScopeState {
  // "This project" starts on the first workspace that owns something, else the first workspace.
  const owner = [...data.rules.map((rule) => rule.projectWorkspace)].find(Boolean);
  return { scope: 'all', workspace: owner ?? data.workspaces[0]?.id ?? '', source: SOURCE_ALL };
}

function Toolbar({
  filter,
  setFilter,
  query,
  setQuery,
  scope,
  setScope,
  workspaces,
  paths,
}: {
  filter: Filter;
  setFilter: (f: Filter) => void;
  query: string;
  setQuery: (q: string) => void;
  scope: ScopeState;
  setScope: (next: ScopeState) => void;
  workspaces: string[];
  /** Source paths of the items listed, for the source filter. */
  paths: readonly string[];
}) {
  const v = useV();
  const options: [Filter, string][] = [
    ['all', v('sw_filter_all')],
    ['on', v('sw_filter_on')],
    ['off', v('sw_filter_off')],
    ['over', v('sw_filter_over')],
  ];
  const scopes: [Scope, string][] = [
    ['all', v('sw_scope_all')],
    ['global', v('sw_scope_global')],
    ['project', v('sw_scope_project')],
  ];
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2">
      <Input
        className="w-72"
        type="search"
        data-search
        placeholder={v('sw_filter_ph')}
        aria-label={v('sw_filter_ph')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <Segmented
        className="ml-2"
        value={filter}
        onValueChange={(next) => setFilter(next as Filter)}
        options={options.map(([key, label]) => ({ value: key, label }))}
      />
      <Segmented
        className="ml-2"
        aria-label={v('sw_scope_label')}
        value={scope.scope}
        onValueChange={(next) => setScope({ ...scope, scope: next as Scope })}
        options={scopes.map(([key, label]) => ({ value: key, label }))}
      />
      {scope.scope === 'project' && workspaces.length > 0 ? (
        <>
          <Label className="sr-only" htmlFor="scope-workspace">
            {v('sw_scope_ws')}
          </Label>
          <FormSelect
            id="scope-workspace"
            value={scope.workspace}
            onValueChange={(next) => setScope({ ...scope, workspace: next })}
            options={workspaces.map((id) => ({ value: id, label: id }))}
          />
        </>
      ) : null}
      <SourceSelect className="ml-2" paths={paths} value={scope.source} onChange={(next) => setScope({ ...scope, source: next })} />
    </div>
  );
}

type RuleEntry = { rule: SwitchRule; item: SwitchItem };
/** A row of the Rules table: a group header (ACC, Shared, one per repo) or one rule under it. */
type RuleListRow = { kind: 'group'; key: string; label: string; hint: string } | ({ kind: 'item' } & RuleEntry);
type Translate = ReturnType<typeof useV>;

/** The group header row, one cell across the table (DataTable `fullRow`). */
function GroupLabel({ label, hint }: { label: string; hint: string }) {
  return (
    <>
      <span className="lbl">{label}</span> <span className="ml-2 text-xs text-muted-foreground">{hint}</span>
    </>
  );
}

/** "Changed" and override tags of a rule row; a component because it reads the stored choice. */
function RuleTags({ item }: { item: SwitchItem }) {
  const global = useChoice(item, null);
  return <Tags item={item} flag={global !== 'inherit' && !item.locked} />;
}

function SkillTags({ item }: { item: SwitchItem }) {
  const global = useChoice(item, null);
  return <Tags item={item} flag={global !== 'inherit'} />;
}

/** Rules table columns. No sorting: the rows are grouped, and a sort would mix the groups. */
function ruleColumns(v: Translate): DataTableColumnDef<RuleListRow>[] {
  return [
    {
      id: 'on',
      enableSorting: false,
      header: v('lr_col_on'),
      cell: ({ row }) => {
        const x = row.original;
        if (x.kind === 'group') return null;
        return x.item.projectWorkspace ? <RepoSwitch item={x.item} workspaceId={x.item.projectWorkspace} /> : <GlobalSwitch item={x.item} />;
      },
      meta: { className: 'w-16' },
    },
    {
      id: 'rule',
      enableSorting: false,
      header: v('lr_col_rule'),
      cell: ({ row }) =>
        row.original.kind === 'item' ? (
          <>
            <p className="font-medium">{row.original.item.title}</p>
            <p className="mono text-xs text-muted-foreground">{row.original.item.id}</p>
          </>
        ) : null,
    },
    {
      id: 'applies',
      enableSorting: false,
      header: v('lr_col_applies'),
      cell: ({ row }) => {
        if (row.original.kind !== 'item') return null;
        const { rule } = row.original;
        return (
          <>
            <Tag>{rule.activation}</Tag>
            {rule.globs.length ? <span className="mono ml-1 text-xs text-muted-foreground">{rule.globs.join(', ')}</span> : null}
          </>
        );
      },
    },
    {
      id: 'repos',
      enableSorting: false,
      header: v('lr_col_repos'),
      cell: ({ row }) => (row.original.kind === 'item' ? <ReposCell item={row.original.item} /> : null),
    },
    {
      id: 'tags',
      enableSorting: false,
      header: () => null,
      cell: ({ row }) => (row.original.kind === 'item' ? <RuleTags item={row.original.item} /> : null),
      meta: { className: 'w-40', cellClassName: 'text-right' },
    },
  ];
}

type SkillEntry = { skill: SwitchSkill; item: SwitchItem };

/** ACC skills table columns. */
function skillColumns(v: Translate): DataTableColumnDef<SkillEntry>[] {
  return [
    {
      id: 'on',
      enableSorting: false,
      header: v('lr_col_on'),
      cell: ({ row }) => <GlobalSwitch item={row.original.item} />,
      meta: { className: 'w-16' },
    },
    {
      id: 'skill',
      accessorFn: ({ item }) => item.id,
      header: ({ column }) => <DataTableColumnHeader column={column}>{v('ls_col_skill')}</DataTableColumnHeader>,
      cell: ({ row }) => (
        <>
          <p className="font-medium">{row.original.item.id}</p>
          <p className="text-xs text-muted-foreground">{row.original.item.description}</p>
        </>
      ),
    },
    {
      id: 'invocation',
      accessorFn: ({ skill }) => skill.invocation,
      header: ({ column }) => <DataTableColumnHeader column={column}>{v('ls_col_invocation')}</DataTableColumnHeader>,
      cell: ({ row }) => <Tag>{row.original.skill.invocation}</Tag>,
    },
    { id: 'repos', enableSorting: false, header: v('lr_col_repos'), cell: ({ row }) => <ReposCell item={row.original.item} /> },
    {
      id: 'tags',
      enableSorting: false,
      header: () => null,
      cell: ({ row }) => <SkillTags item={row.original.item} />,
      meta: { className: 'w-40', cellClassName: 'text-right' },
    },
  ];
}

/** Spec Kit skills table columns: where each one comes from and the Spec Kit version per repo. */
function speckitColumns(v: Translate): DataTableColumnDef<SkillEntry>[] {
  return [
    {
      id: 'on',
      enableSorting: false,
      header: v('lr_col_on'),
      cell: ({ row }) => <GlobalSwitch item={row.original.item} />,
      meta: { className: 'w-16' },
    },
    {
      id: 'skill',
      accessorFn: ({ item }) => item.id,
      header: ({ column }) => <DataTableColumnHeader column={column}>{v('ls_col_skill')}</DataTableColumnHeader>,
      cell: ({ row }) => (
        <>
          <p className="font-medium">{row.original.item.id}</p>
          <p className="text-xs text-muted-foreground">{row.original.item.description}</p>
        </>
      ),
    },
    {
      id: 'source',
      accessorFn: ({ skill }) => skill.speckit?.source ?? '',
      header: ({ column }) => <DataTableColumnHeader column={column}>{v('ls_col_source')}</DataTableColumnHeader>,
      cell: ({ row }) => <Tag>{row.original.skill.speckit?.source}</Tag>,
    },
    {
      id: 'repos',
      enableSorting: false,
      header: v('lr_col_repos'),
      cell: ({ row }) =>
        row.original.skill.speckit?.repos.map((repo, i) => (
          <span key={repo.id}>
            {i ? ', ' : ''}
            <R kind="repo">{repo.id}</R>
          </span>
        )),
      meta: { cellClassName: 'mono text-xs' },
    },
    {
      id: 'version',
      enableSorting: false,
      header: v('ls_col_version'),
      cell: ({ row }) => [...new Set(row.original.skill.speckit?.repos.map((repo) => repo.version ?? '?'))].join(', '),
      meta: { cellClassName: 'mono text-xs' },
    },
  ];
}

/** Row tint and `data-row` of a skill row; the open one keeps the selected tint while its drawer shows. */
function skillRowClass(open: string | null) {
  return ({ item }: SkillEntry) => `cursor-pointer hover:bg-accent/40 ${open === item.id ? 'bg-accent/40' : ''}`;
}

const skillRowProps = ({ item }: SkillEntry) => ({ 'data-row': item.id });

export function SkillsList({ data }: { data: SwitchData }) {
  const v = useV();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<string>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [scopeState, setScopeState] = useState<ScopeState>(() => initialScope(data));
  const items = useMemo(() => data.skills.map((skill) => ({ skill, item: switchItemOf(data, skill) })), [data]);
  const own = items.filter(({ skill }) => !skill.speckit);
  const speckit = items.filter(({ skill }) => skill.speckit);
  const shownOwn = own.filter(({ item }) => matches(item, filter, query, scopeState));
  const shownKit = speckit.filter(({ skill, item }) => (source === 'all' || skill.speckit?.source === source) && matches(item, filter, query, scopeState));
  const detail = items.find(({ item }) => item.id === open);
  const ownColumns = useMemo(() => skillColumns(v), [v]);
  const kitColumns = useMemo(() => speckitColumns(v), [v]);
  return (
    <div data-page="library-skills">
      <SectionMotion index={0}>
        <h1 className="text-xl font-semibold">{v('ls_title')}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">{v('ls_sub')}</p>
      </SectionMotion>
      <SectionMotion index={1}>
        <Toolbar
          filter={filter}
          setFilter={setFilter}
          query={query}
          setQuery={setQuery}
          scope={scopeState}
          setScope={setScopeState}
          workspaces={data.workspaces.map((w) => w.id)}
          paths={data.skills.map((skill) => skill.sourcePath)}
        />
      </SectionMotion>
      <SectionMotion index={2}>
        <Card size="flat" className="mt-4 overflow-hidden">
          <DataTable
            layout="auto"
            columns={ownColumns}
            data={shownOwn}
            getRowId={({ item }) => item.id}
            onRowClick={({ item }) => setOpen(item.id)}
            rowClassName={skillRowClass(open)}
            rowProps={skillRowProps}
            // The group label of the ACC skills; Spec Kit skills have theirs in the card header below.
            toolbar={() => (
              <div className="border-b bg-muted/40 px-3 py-1.5">
                <span className="lbl">{v('ls_g_own')}</span>
              </div>
            )}
            empty={own.length === 0 ? v('ls_empty') : undefined}
          />
        </Card>
        {own.length > 0 && shownOwn.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p> : null}
      </SectionMotion>
      <SectionMotion index={3}>
        <Card size="flat" className="mt-6 overflow-hidden" data-group="speckit">
          <div className="border-b bg-muted/40 px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                <span className="lbl">{v('ls_g_speckit')}</span> <span className="ml-2 text-xs text-muted-foreground">{v('ls_g_speckit_h')}</span>
              </p>
              {speckit.length > 0 ? <SourceFilter sources={data.speckit.extensions} value={source} onChange={setSource} /> : null}
            </div>
          </div>
          <DataTable
            layout="auto"
            columns={kitColumns}
            data={shownKit}
            getRowId={({ item }) => item.id}
            onRowClick={({ item }) => setOpen(item.id)}
            rowClassName={skillRowClass(open)}
            rowProps={skillRowProps}
            empty={speckit.length === 0 ? v('ls_sk_none_here') : undefined}
          />
        </Card>
        {speckit.length > 0 && shownKit.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p> : null}
        <p className="mt-3 text-xs text-muted-foreground">{v('ls_sk_switch_hint')}</p>
      </SectionMotion>
      <SwitchDetailSheet entry={detail?.skill} item={detail?.item} onClose={() => setOpen(null)} />
    </div>
  );
}

function SourceFilter({ sources, value, onChange }: { sources: string[]; value: string; onChange: (value: string) => void }) {
  const v = useV();
  return (
    <Label className="flex items-center gap-2 text-xs text-muted-foreground">
      <span>{v('ls_col_source')}</span>
      <FormSelect
        value={value}
        aria-label={v('ls_col_source')}
        onValueChange={onChange}
        options={[{ value: 'all', label: v('ls_ext_all') }, { value: 'core', label: v('ls_ext_core') }, ...sources.map((id) => ({ value: id, label: id }))]}
      />
    </Label>
  );
}

/** Per repo: Spec Kit's version there and how each AI tool receives the skill. Read only. */
function SpeckitDetail({ item }: { item: SwitchItem }) {
  const v = useV();
  const info = item.speckit;
  if (!info) return null;
  return (
    <div className="mt-4" data-speckit-detail>
      <h3 className="lbl">{v('ls_sk_receives')}</h3>
      <ul className="mt-2 divide-y rounded-md border text-[13px]">
        {info.repos.map((repo) => (
          <li key={repo.id} className="px-3 py-2">
            <p className="flex items-center justify-between gap-2">
              <span className="mono">
                <R kind="repo">{repo.id}</R>
              </span>
              <span className="mono text-xs text-muted-foreground">{repo.version ?? '?'}</span>
            </p>
            <p className="mt-1 flex flex-wrap gap-1">
              {repo.tools.map((tool) => (
                <Tag key={tool.tool}>
                  {tool.tool}: {tool.how}
                </Tag>
              ))}
              <Tag>all: MCP</Tag>
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{v('ls_sk_switch_hint')}</p>
    </div>
  );
}

/**
 * The Sheet stays mounted while closed so base-ui can run its enter transition (a popup that mounts
 * already open skips it) and its exit transition (unmounting on close cuts it). The last shown entry
 * is kept so the content does not vanish while the drawer slides out.
 */
function SwitchDetailSheet({ entry, item, onClose }: { entry?: SwitchRule | SwitchSkill; item?: SwitchItem; onClose: () => void }) {
  const [last, setLast] = useState<{ entry: SwitchRule | SwitchSkill; item: SwitchItem } | null>(null);
  if (entry && item && item !== last?.item) setLast({ entry, item });
  const shown = entry && item ? { entry, item } : last;
  return (
    <Sheet open={Boolean(entry && item)} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="top-13 w-96 overflow-y-auto px-6 py-6 sm:max-w-96" aria-label={shown?.item.title}>
        {shown ? <SwitchDetailBody entry={shown.entry} item={shown.item} onClose={onClose} /> : null}
      </SheetContent>
    </Sheet>
  );
}
function SwitchDetailBody({ entry, item, onClose }: { entry: SwitchRule | SwitchSkill; item: SwitchItem; onClose: () => void }) {
  const v = useV();
  const [pathCopied, setPathCopied] = useState(false);
  const global = useChoice(item, null);
  const globalResult = useResult(item, null);
  const detailHref = item.kind === 'rule' ? `/library/rules/${encodeURIComponent(item.id)}` : `/library/skills/${encodeURIComponent(item.id)}`;
  return (
    <>
      <SheetHeader className="flex-row items-start justify-between gap-2 space-y-0 p-0">
        <div className="text-left">
          <SheetTitle className="text-[15px] font-semibold">{item.title}</SheetTitle>
          <SheetDescription className="mono text-xs">{item.id}</SheetDescription>
        </div>
        <Button type="button" variant="ghost" className="px-2" aria-label={v('dr_close')} onClick={onClose}>
          <Icon n="x" />
        </Button>
      </SheetHeader>
      <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-y-2 text-[13px]">
        <dt className="text-muted-foreground">{v('dr_default')}</dt>
        <dd>
          {item.defaultOn ? v('sw_on') : v('sw_off')}
          {item.locked ? ` Â· ${v('dr_locked_suffix')}` : ''}
        </dd>
        <dt className="text-muted-foreground">{v('dr_global')}</dt>
        <dd>
          {item.projectWorkspace ? (
            'â€”'
          ) : item.locked ? (
            v('dr_on_locked')
          ) : global === 'inherit' ? (
            v('dr_follows_default')
          ) : (
            <>
              {globalResult.on ? v('sw_on') : v('sw_off')} <Tag>{v('sw_changed')}</Tag>
            </>
          )}
        </dd>
        {'activation' in entry ? (
          <>
            <dt className="text-muted-foreground">{v('dr_applies')}</dt>
            <dd>
              {entry.activation}
              {entry.globs.length ? <span className="mono text-xs"> Â· {entry.globs.join(', ')}</span> : null}
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{v('dr_source')}</dt>
        <dd className="mono text-xs break-all">{item.sourcePath}</dd>
      </dl>
      {item.projectWorkspace ? <p className="mt-4 text-[13px] text-muted-foreground">{v('dr_project_note', { ws: item.projectWorkspace })}</p> : null}
      {item.speckit ? <SpeckitDetail item={item} /> : null}
      <h3 className="lbl mt-6">{v('dr_per_repo')}</h3>
      {item.workspaces.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">{v('sw_no_workspaces')}</p>
      ) : (
        <ul className="mt-2 divide-y rounded-md border">
          {item.workspaces.map((w) => (
            <RepoLine key={w.id} item={item} workspaceId={w.id} />
          ))}
        </ul>
      )}
      <div className="mt-6 flex gap-2">
        <Button variant="secondary" render={<Link href={detailHref} />} nativeButton={false}>
          {v('dr_full_page')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            void navigator.clipboard?.writeText(item.sourcePath).then(() => {
              setPathCopied(true);
              setTimeout(() => setPathCopied(false), 1200);
            });
          }}
        >
          <MorphStateIcon off="copy" on="tick" state={pathCopied} />
          {v('dr_copy_path')}
        </Button>
      </div>
    </>
  );
}

function RepoLine({ item, workspaceId }: { item: SwitchItem; workspaceId: string }) {
  const v = useV();
  const result = useResult(item, workspaceId);
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-[13px]">
      <Link className="mono flex-1 truncate hover:underline" href={`/workspaces/${encodeURIComponent(workspaceId)}?tab=rules`}>
        <R kind="repo">{workspaceId}</R>
      </Link>
      <span className="text-xs text-muted-foreground">
        <DecidedBy by={result.decidedBy} kind={item.kind} />
      </span>
      {item.locked ? <LockIcon /> : null}
      <ResultChip on={result.on} />
      <span className="sr-only">{v('dr_per_repo')}</span>
    </li>
  );
}
