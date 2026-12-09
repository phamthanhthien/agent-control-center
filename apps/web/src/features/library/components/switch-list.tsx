'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Tag } from '@acc/ui/components/tag';
import { Button } from '@acc/ui/components/button';
import { FormSelect } from '@/components/common/form-select';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { SoonButton } from '@/components/common/soon-button';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Icon } from '@/components/common/icon';
import { MorphStateIcon } from '@/components/common/morph-state-icon';
import { useV } from '@/lib/i18n/use-i18n';
import { R } from '@/components/common/redact';
import type { SwitchData, SwitchRule, SwitchSkill } from '@/lib/server/switches';
import { Segmented } from '@/components/common/segmented';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@acc/ui/components/sheet';
import { Card } from '@acc/ui/components/card';
import {
  DecidedBy,
  GlobalSwitch,
  LockIcon,
  RepoSwitch,
  ResultChip,
  storedChoice,
  useChoice,
  useResult,
  type SwitchItem,
} from '@/components/common/switch-parts';

/** Library › Rules and Library › Skills: one global switch per row, filter, and a drawer with the state per repo. */

type Filter = 'all' | 'on' | 'off' | 'over';
/** Where an item comes from: the registry (global), or one project (its own rules, Spec Kit skills). */
type Scope = 'all' | 'global' | 'project';

interface ScopeState {
  scope: Scope;
  workspace: string;
}

function inScope(item: SwitchItem, { scope, workspace }: ScopeState): boolean {
  const owned = Boolean(item.projectWorkspace) || Boolean(item.speckit);
  if (scope === 'global') return !owned;
  if (scope === 'project') return item.projectWorkspace === workspace || Boolean(item.speckit?.repos.some((repo) => repo.id === workspace));
  return true;
}

function asItem(entry: SwitchRule | SwitchSkill): SwitchItem {
  return {
    kind: entry.kind,
    id: entry.id,
    title: entry.title,
    description: entry.description,
    locked: entry.locked,
    defaultOn: entry.defaultOn,
    global: entry.global,
    table: entry.table,
    workspaces: entry.workspaces.map((w) => ({ id: w.id, choice: w.choice })),
    sourcePath: entry.sourcePath,
    ...(entry.projectWorkspace ? { projectWorkspace: entry.projectWorkspace } : {}),
    ...('speckit' in entry && entry.speckit ? { speckit: entry.speckit } : {}),
  };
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
  if (ids.length === 0) return <span className="text-muted-foreground">—</span>;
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
      <span>{v('sw_n_repos', { n: on.length })}</span> <span className="text-muted-foreground">· {v('sw_off_in', { n: ids.length - on.length })}</span>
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
  const items = useMemo(() => data.rules.map((rule) => ({ rule, item: asItem(rule) })), [data.rules]);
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
  const detail = items.find(({ item }) => item.id === open);
  return (
    <div data-page="library-rules">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{v('lr_title')}</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">{v('lr_sub')}</p>
        </div>
        <SoonButton hint={v('lr_new_hint')}>
          {v('lr_new')} <Tag>{v('lr_later')}</Tag>
        </SoonButton>
      </div>
      <Toolbar
        filter={filter}
        setFilter={setFilter}
        query={query}
        setQuery={setQuery}
        scope={scopeState}
        setScope={setScopeState}
        workspaces={data.workspaces.map((w) => w.id)}
      />
      <Card size="flat" className="mt-4 overflow-hidden">
        {items.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{v('lr_empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">{v('lr_col_on')}</TableHead>
                <TableHead>{v('lr_col_rule')}</TableHead>
                <TableHead>{v('lr_col_applies')}</TableHead>
                <TableHead>{v('lr_col_repos')}</TableHead>
                <TableHead className="w-40" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => (
                <GroupRows
                  key={group.key}
                  label={group.label}
                  hint={group.hint}
                  rows={group.rows}
                  filter={filter}
                  query={query}
                  scopeState={scopeState}
                  open={open}
                  setOpen={setOpen}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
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
  return { scope: 'all', workspace: owner ?? data.workspaces[0]?.id ?? '' };
}

function Toolbar({
  filter,
  setFilter,
  query,
  setQuery,
  scope,
  setScope,
  workspaces,
}: {
  filter: Filter;
  setFilter: (f: Filter) => void;
  query: string;
  setQuery: (q: string) => void;
  scope: ScopeState;
  setScope: (next: ScopeState) => void;
  workspaces: string[];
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
    </div>
  );
}

function GroupRows({
  label,
  hint,
  rows,
  filter,
  query,
  scopeState,
  open,
  setOpen,
}: {
  label: string;
  hint: string;
  rows: { rule: SwitchRule; item: SwitchItem }[];
  filter: Filter;
  query: string;
  scopeState: ScopeState;
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const shown = rows.filter(({ item }) => matches(item, filter, query, scopeState));
  if (shown.length === 0) return null;
  return (
    <>
      <TableRow>
        <TableCell colSpan={5} className="border-t bg-muted/40 px-3 py-1.5">
          <span className="lbl">{label}</span> <span className="ml-2 text-xs text-muted-foreground">{hint}</span>
        </TableCell>
      </TableRow>
      {shown.map(({ rule, item }) => (
        <RuleRow key={item.id} rule={rule} item={item} selected={open === item.id} onOpen={() => setOpen(item.id)} />
      ))}
    </>
  );
}

function RuleRow({ rule, item, selected, onOpen }: { rule: SwitchRule; item: SwitchItem; selected: boolean; onOpen: () => void }) {
  const global = useChoice(item, null);
  return (
    <TableRow className={`cursor-pointer hover:bg-accent/40 ${selected ? 'bg-accent/40' : ''}`} onClick={onOpen} data-row={item.id}>
      <TableCell>{item.projectWorkspace ? <RepoSwitch item={item} workspaceId={item.projectWorkspace} /> : <GlobalSwitch item={item} />}</TableCell>
      <TableCell>
        <p className="font-medium">{item.title}</p>
        <p className="mono text-xs text-muted-foreground">{item.id}</p>
      </TableCell>
      <TableCell>
        <Tag>{rule.activation}</Tag>
        {rule.globs.length ? <span className="mono ml-1 text-xs text-muted-foreground">{rule.globs.join(', ')}</span> : null}
      </TableCell>
      <TableCell>
        <ReposCell item={item} />
      </TableCell>
      <TableCell className="text-right">
        <Tags item={item} flag={global !== 'inherit' && !item.locked} />
      </TableCell>
    </TableRow>
  );
}

export function SkillsList({ data }: { data: SwitchData }) {
  const v = useV();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [source, setSource] = useState<string>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [scopeState, setScopeState] = useState<ScopeState>(() => initialScope(data));
  const items = useMemo(() => data.skills.map((skill) => ({ skill, item: asItem(skill) })), [data.skills]);
  const own = items.filter(({ skill }) => !skill.speckit);
  const speckit = items.filter(({ skill }) => skill.speckit);
  const shownOwn = own.filter(({ item }) => matches(item, filter, query, scopeState));
  const shownKit = speckit.filter(({ skill, item }) => (source === 'all' || skill.speckit?.source === source) && matches(item, filter, query, scopeState));
  const detail = items.find(({ item }) => item.id === open);
  return (
    <div data-page="library-skills">
      <h1 className="text-xl font-semibold">{v('ls_title')}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{v('ls_sub')}</p>
      <Toolbar
        filter={filter}
        setFilter={setFilter}
        query={query}
        setQuery={setQuery}
        scope={scopeState}
        setScope={setScopeState}
        workspaces={data.workspaces.map((w) => w.id)}
      />
      <Card size="flat" className="mt-4 overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16">{v('lr_col_on')}</TableHead>
              <TableHead>{v('ls_col_skill')}</TableHead>
              <TableHead>{v('ls_col_invocation')}</TableHead>
              <TableHead>{v('lr_col_repos')}</TableHead>
              <TableHead className="w-40" />
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell colSpan={5} className="border-t bg-muted/40 px-3 py-1.5">
                <span className="lbl">{v('ls_g_own')}</span>
              </TableCell>
            </TableRow>
            {own.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="px-4 py-6 text-center text-[13px] text-muted-foreground">
                  {v('ls_empty')}
                </TableCell>
              </TableRow>
            ) : (
              shownOwn.map(({ skill, item }) => (
                <SkillRow key={item.id} skill={skill} item={item} selected={open === item.id} onOpen={() => setOpen(item.id)} />
              ))
            )}
          </TableBody>
        </Table>
      </Card>
      {own.length > 0 && shownOwn.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p> : null}
      <Card size="flat" className="mt-6 overflow-hidden" data-group="speckit">
        <div className="border-b bg-muted/40 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p>
              <span className="lbl">{v('ls_g_speckit')}</span> <span className="ml-2 text-xs text-muted-foreground">{v('ls_g_speckit_h')}</span>
            </p>
            {speckit.length > 0 ? <SourceFilter sources={data.speckit.extensions} value={source} onChange={setSource} /> : null}
          </div>
        </div>
        {speckit.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{v('ls_sk_none_here')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16">{v('lr_col_on')}</TableHead>
                <TableHead>{v('ls_col_skill')}</TableHead>
                <TableHead>{v('ls_col_source')}</TableHead>
                <TableHead>{v('lr_col_repos')}</TableHead>
                <TableHead>{v('ls_col_version')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shownKit.map(({ skill, item }) => (
                <TableRow
                  key={item.id}
                  className={`cursor-pointer hover:bg-accent/40 ${open === item.id ? 'bg-accent/40' : ''}`}
                  onClick={() => setOpen(item.id)}
                  data-row={item.id}
                >
                  <TableCell>
                    <GlobalSwitch item={item} />
                  </TableCell>
                  <TableCell>
                    <p className="font-medium">{item.id}</p>
                    <p className="text-xs text-muted-foreground">{item.description}</p>
                  </TableCell>
                  <TableCell>
                    <Tag>{skill.speckit?.source}</Tag>
                  </TableCell>
                  <TableCell className="mono text-xs">
                    {skill.speckit?.repos.map((repo, i) => (
                      <span key={repo.id}>
                        {i ? ', ' : ''}
                        <R kind="repo">{repo.id}</R>
                      </span>
                    ))}
                  </TableCell>
                  <TableCell className="mono text-xs">{[...new Set(skill.speckit?.repos.map((repo) => repo.version ?? '?'))].join(', ')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {speckit.length > 0 && shownKit.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p> : null}
      <p className="mt-3 text-xs text-muted-foreground">{v('ls_sk_switch_hint')}</p>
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

function SkillRow({ skill, item, selected, onOpen }: { skill: SwitchSkill; item: SwitchItem; selected: boolean; onOpen: () => void }) {
  const global = useChoice(item, null);
  return (
    <TableRow className={`cursor-pointer hover:bg-accent/40 ${selected ? 'bg-accent/40' : ''}`} onClick={onOpen} data-row={item.id}>
      <TableCell>
        <GlobalSwitch item={item} />
      </TableCell>
      <TableCell>
        <p className="font-medium">{item.id}</p>
        <p className="text-xs text-muted-foreground">{item.description}</p>
      </TableCell>
      <TableCell>
        <Tag>{skill.invocation}</Tag>
      </TableCell>
      <TableCell>
        <ReposCell item={item} />
      </TableCell>
      <TableCell className="text-right">
        <Tags item={item} flag={global !== 'inherit'} />
      </TableCell>
    </TableRow>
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
          {item.locked ? ` · ${v('dr_locked_suffix')}` : ''}
        </dd>
        <dt className="text-muted-foreground">{v('dr_global')}</dt>
        <dd>
          {item.projectWorkspace ? (
            '—'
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
              {entry.globs.length ? <span className="mono text-xs"> · {entry.globs.join(', ')}</span> : null}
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
