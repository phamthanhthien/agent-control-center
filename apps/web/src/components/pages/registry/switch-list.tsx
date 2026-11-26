'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Icon } from '@/components/acc/icon';
import { useV } from '@/components/acc/i18n';
import { R } from '@/components/acc/redact';
import type { SwitchData, SwitchRule, SwitchSkill } from '@/lib/data/switches';
import { DecidedBy, GlobalSwitch, LockIcon, ResultChip, storedChoice, useChoice, useResult, type SwitchItem } from './switch-parts';

/** Library › Rules and Library › Skills: one global switch per row, filter, and a drawer with the state per repo. */

type Filter = 'all' | 'on' | 'off' | 'over';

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
      {flag ? <span className="tag">{v('sw_changed')}</span> : null}{' '}
      {n ? <span className="tag">{n === 1 ? v('sw_override_one') : v('sw_override_n', { n })}</span> : null}
    </>
  );
}

export function RulesList({ data }: { data: SwitchData }) {
  const v = useV();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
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
        <button type="button" className="btn" disabled aria-disabled="true" title={v('lr_new_hint')}>
          {v('lr_new')} <span className="tag">{v('lr_later')}</span>
        </button>
      </div>
      <Toolbar filter={filter} setFilter={setFilter} query={query} setQuery={setQuery} />
      <div className="card mt-4 overflow-hidden">
        {items.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{v('lr_empty')}</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th w-16">{v('lr_col_on')}</th>
                <th className="th">{v('lr_col_rule')}</th>
                <th className="th">{v('lr_col_applies')}</th>
                <th className="th">{v('lr_col_repos')}</th>
                <th className="th w-40" />
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <GroupRows
                  key={group.key}
                  label={group.label}
                  hint={group.hint}
                  rows={group.rows}
                  filter={filter}
                  query={query}
                  open={open}
                  setOpen={setOpen}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {items.length > 0 && !items.some(({ item }) => matches(item, filter, query)) ? (
        <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p>
      ) : null}
      {detail ? <Drawer entry={detail.rule} item={detail.item} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function matches(item: SwitchItem, filter: Filter, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q && !`${item.id} ${item.title}`.toLowerCase().includes(q)) return false;
  const on = item.table[item.global].inherit.on;
  if (filter === 'on') return on;
  if (filter === 'off') return !on;
  if (filter === 'over') return item.global !== 'inherit' || overrideCount(item) > 0;
  return true;
}

function Toolbar({ filter, setFilter, query, setQuery }: { filter: Filter; setFilter: (f: Filter) => void; query: string; setQuery: (q: string) => void }) {
  const v = useV();
  const options: [Filter, string][] = [
    ['all', v('sw_filter_all')],
    ['on', v('sw_filter_on')],
    ['off', v('sw_filter_off')],
    ['over', v('sw_filter_over')],
  ];
  return (
    <div className="mt-5 flex items-center gap-2">
      <input
        className="inp w-72"
        type="search"
        data-search
        placeholder={v('sw_filter_ph')}
        aria-label={v('sw_filter_ph')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="seg ml-2" role="group">
        {options.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function GroupRows({
  label,
  hint,
  rows,
  filter,
  query,
  open,
  setOpen,
}: {
  label: string;
  hint: string;
  rows: { rule: SwitchRule; item: SwitchItem }[];
  filter: Filter;
  query: string;
  open: string | null;
  setOpen: (id: string | null) => void;
}) {
  const shown = rows.filter(({ item }) => matches(item, filter, query));
  if (shown.length === 0) return null;
  return (
    <>
      <tr>
        <td colSpan={5} className="border-t bg-muted/40 px-3 py-1.5">
          <span className="lbl">{label}</span> <span className="ml-2 text-xs text-muted-foreground">{hint}</span>
        </td>
      </tr>
      {shown.map(({ rule, item }) => (
        <RuleRow key={item.id} rule={rule} item={item} selected={open === item.id} onOpen={() => setOpen(item.id)} />
      ))}
    </>
  );
}

function RuleRow({ rule, item, selected, onOpen }: { rule: SwitchRule; item: SwitchItem; selected: boolean; onOpen: () => void }) {
  const global = useChoice(item, null);
  return (
    <tr className={`cursor-pointer hover:bg-accent/40 ${selected ? 'bg-accent/40' : ''}`} onClick={onOpen} data-row={item.id}>
      <td className="td">
        <GlobalSwitch item={item} />
      </td>
      <td className="td">
        <p className="font-medium">{item.title}</p>
        <p className="mono text-xs text-muted-foreground">{item.id}</p>
      </td>
      <td className="td">
        <span className="tag">{rule.activation}</span>
        {rule.globs.length ? <span className="mono ml-1 text-xs text-muted-foreground">{rule.globs.join(', ')}</span> : null}
      </td>
      <td className="td">
        <ReposCell item={item} />
      </td>
      <td className="td text-right">
        <Tags item={item} flag={global !== 'inherit' && !item.locked} />
      </td>
    </tr>
  );
}

export function SkillsList({ data }: { data: SwitchData }) {
  const v = useV();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const items = useMemo(() => data.skills.map((skill) => ({ skill, item: asItem(skill) })), [data.skills]);
  const shown = items.filter(({ item }) => matches(item, filter, query));
  const detail = items.find(({ item }) => item.id === open);
  return (
    <div data-page="library-skills">
      <h1 className="text-xl font-semibold">{v('ls_title')}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{v('ls_sub')}</p>
      <Toolbar filter={filter} setFilter={setFilter} query={query} setQuery={setQuery} />
      <div className="card mt-4 overflow-hidden">
        {items.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{v('ls_empty')}</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th w-16">{v('lr_col_on')}</th>
                <th className="th">{v('ls_col_skill')}</th>
                <th className="th">{v('ls_col_invocation')}</th>
                <th className="th">{v('lr_col_repos')}</th>
                <th className="th w-40" />
              </tr>
            </thead>
            <tbody>
              {shown.map(({ skill, item }) => (
                <SkillRow key={item.id} skill={skill} item={item} selected={open === item.id} onOpen={() => setOpen(item.id)} />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {items.length > 0 && shown.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">{v('sw_none_match')}</p> : null}
      {detail ? <Drawer entry={detail.skill} item={detail.item} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function SkillRow({ skill, item, selected, onOpen }: { skill: SwitchSkill; item: SwitchItem; selected: boolean; onOpen: () => void }) {
  const global = useChoice(item, null);
  return (
    <tr className={`cursor-pointer hover:bg-accent/40 ${selected ? 'bg-accent/40' : ''}`} onClick={onOpen} data-row={item.id}>
      <td className="td">
        <GlobalSwitch item={item} />
      </td>
      <td className="td">
        <p className="font-medium">{item.id}</p>
        <p className="text-xs text-muted-foreground">{item.description}</p>
      </td>
      <td className="td">
        <span className="tag">{skill.invocation}</span>
      </td>
      <td className="td">
        <ReposCell item={item} />
      </td>
      <td className="td text-right">
        <Tags item={item} flag={global !== 'inherit'} />
      </td>
    </tr>
  );
}

function Drawer({ entry, item, onClose }: { entry: SwitchRule | SwitchSkill; item: SwitchItem; onClose: () => void }) {
  const v = useV();
  const global = useChoice(item, null);
  const globalResult = useResult(item, null);
  const detailHref = item.kind === 'rule' ? `/library/rules/${encodeURIComponent(item.id)}` : `/library/skills/${encodeURIComponent(item.id)}`;
  return (
    <aside className="fixed top-13 right-0 bottom-0 z-30 w-96 overflow-y-auto border-l bg-background px-6 py-6 shadow-lg" aria-label={item.title}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">{item.title}</h2>
          <p className="mono text-xs text-muted-foreground">{item.id}</p>
        </div>
        <button type="button" className="btn btn-g px-2" aria-label={v('dr_close')} onClick={onClose}>
          <Icon n="x" />
        </button>
      </div>
      <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-y-2 text-[13px]">
        <dt className="text-muted-foreground">{v('dr_default')}</dt>
        <dd>
          {item.defaultOn ? v('sw_on') : v('sw_off')}
          {item.locked ? ` · ${v('dr_locked_suffix')}` : ''}
        </dd>
        <dt className="text-muted-foreground">{v('dr_global')}</dt>
        <dd>
          {item.locked ? (
            v('dr_on_locked')
          ) : global === 'inherit' ? (
            v('dr_follows_default')
          ) : (
            <>
              {globalResult.on ? v('sw_on') : v('sw_off')} <span className="tag">{v('sw_changed')}</span>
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
        <Link className="btn" href={detailHref}>
          {v('dr_full_page')}
        </Link>
        <button type="button" className="btn btn-g" onClick={() => void navigator.clipboard?.writeText(item.sourcePath)}>
          <Icon n="copy" />
          {v('dr_copy_path')}
        </button>
      </div>
    </aside>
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
