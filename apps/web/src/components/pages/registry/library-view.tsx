'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HintLine, useT } from '@/components/acc/i18n';
import { Icon } from '@/components/acc/icon';
import { Tip } from '@/components/acc/tip';
import { useHash } from '@/components/shell';
import type { LibraryData, RuleItem } from '@/lib/data/registry';
import { REGISTRY_DICT } from '@/lib/dict/registry';
import { ModePill, TARGET_META } from './parts';
import { RulePane } from './rule-pane';

type TabId = 'rules' | 'skills' | 'prompts';
const MODE_CYCLE = ['all', 'always', 'glob', 'auto', 'manual'] as const;

function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
  return [...map.entries()];
}

export function LibraryView({ data }: { data: LibraryData }) {
  const t = useT();
  const hash = useHash();
  const [picked, setPicked] = useState<TabId | null>(null);
  const tab: TabId = picked ?? (hash === '#skills' ? 'skills' : hash === '#prompts' ? 'prompts' : 'rules');
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<(typeof MODE_CYCLE)[number]>('all');
  const [sel, setSel] = useState<string | null>(null);
  const query = q.trim().toLowerCase();
  const rules = data.rules.filter(
    (r) => (mode === 'all' || r.activation === mode) && (!query || [r.id, r.title, r.path, ...r.tags].some((s) => s.toLowerCase().includes(query)))
  );
  const skills = data.skills.filter((s) => !query || [s.name, s.description, s.path, ...s.tags].some((x) => x.toLowerCase().includes(query)));
  const current: RuleItem | undefined = data.rules.find((r) => r.id === sel) ?? rules[0] ?? data.rules[0];
  const cycle = () => setMode(MODE_CYCLE[(MODE_CYCLE.indexOf(mode) + 1) % MODE_CYCLE.length] ?? 'all');
  const tabs: [TabId, string, number][] = [
    ['rules', 'Rules', data.rules.length],
    ['skills', 'Skills', data.skills.length],
    ['prompts', 'Prompts', data.promptCount],
  ];
  const tabKeys = tabs.map((x) => x[0]);

  return (
    <div data-page="library" className="-m-6 flex h-[calc(100vh-3.25rem)]">
      <section className="flex w-[400px] shrink-0 flex-col border-r" aria-label="Library list">
        <div className="space-y-2 border-b p-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-semibold">Library</h1>
            <button className="btn" disabled aria-disabled="true" title="Coming later: Phase 1 is read-only. Create rules as files in registry/rules/.">
              <Icon n="plus" />
              New rule<span className="tag ml-1">Coming later</span>
            </button>
          </div>
          <HintLine t={REGISTRY_DICT['lib.list']} />
          <div
            className="seg w-full"
            role="tablist"
            onKeyDown={(e) => {
              const i = tabKeys.indexOf(tab);
              if (e.key === 'ArrowRight') setPicked(tabKeys[(i + 1) % 3] ?? 'rules');
              if (e.key === 'ArrowLeft') setPicked(tabKeys[(i + 2) % 3] ?? 'rules');
            }}
          >
            {tabs.map(([id, label, n]) => (
              <button key={id} role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className="flex-1" onClick={() => setPicked(id)}>
                {label} <span className="text-muted-foreground tabular-nums">{n}</span>
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input className="inp flex-1" placeholder="Filter by id, tag, path…" aria-label="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
            <div
              role="button"
              tabIndex={0}
              className="btn"
              onClick={cycle}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  cycle();
                }
              }}
            >
              Mode: {mode}
              <Tip k="rulemode" />
            </div>
          </div>
          {mode !== 'all' ? (
            <div className="flex flex-wrap gap-1.5">
              <button className="tag" onClick={() => setMode('all')} aria-label={`${t('cancel')} mode:${mode}`}>
                mode:{mode} ✕
              </button>
            </div>
          ) : null}
        </div>

        {tab === 'skills' ? (
          <div className="flex-1 overflow-auto" role="listbox" aria-label="Skills">
            {groupBy(skills, (s) => s.group).map(([group, items]) => (
              <div key={group}>
                <p className="lbl sticky top-0 bg-background/95 px-3 py-1.5 backdrop-blur">
                  {group} · {items.length}
                </p>
                {items.map((s) => (
                  <Link
                    key={s.name}
                    href={`/library/skills/${s.name}`}
                    role="option"
                    aria-selected={false}
                    className="block border-l-2 border-transparent px-3 py-2.5 hover:bg-accent/40"
                  >
                    <b className="mono text-[13px]">{s.name}</b>
                    <p className="mt-0.5 text-xs text-muted-foreground">{s.description}</p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <span className="mode">
                        <Icon n={s.invocation === 'auto' ? 'sparkles' : 'hand'} className="size-3" />
                        {s.invocation}
                      </span>
                      {s.tags.map((tg) => (
                        <span key={tg} className="tag">
                          {tg}
                        </span>
                      ))}
                    </div>
                  </Link>
                ))}
              </div>
            ))}
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">{data.skills.length} skills</p>
          </div>
        ) : null}

        {tab === 'prompts' ? (
          <div className="flex-1 overflow-auto p-4 text-[13px] text-muted-foreground">
            Prompts have their own page.{' '}
            <Link href="/prompts" className="text-primary hover:underline">
              Open Prompts
            </Link>
          </div>
        ) : null}

        {tab === 'rules' ? (
          <>
            <div className="flex-1 overflow-auto" role="listbox" aria-label="Rules">
              {groupBy(rules, (r) => r.group).map(([group, items]) => (
                <div key={group}>
                  <p className="lbl sticky top-0 bg-background/95 px-3 py-1.5 backdrop-blur">
                    {group} · {items.length}
                  </p>
                  {items.map((r) => {
                    const on = current?.id === r.id;
                    return (
                      <Link
                        key={r.id}
                        href={`/library/rules/${r.id}`}
                        role="option"
                        aria-selected={on}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          setSel(r.id);
                        }}
                        className={`block border-l-2 px-3 py-2.5 ${on ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-accent/40'}`}
                      >
                        <div className="flex items-center gap-2">
                          <b className="truncate text-[13px]">{r.title}</b>
                          {r.locked ? (
                            <Tip k="flag_locked" className="tag text-primary">
                              <Icon n="lock" className="size-3" />
                              locked
                            </Tip>
                          ) : null}
                          {r.critical ? (
                            <Tip k="flag_critical" className="tag">
                              <Icon n="shield" className="size-3" />
                              critical
                            </Tip>
                          ) : null}
                        </div>
                        <p className="mono mt-0.5 text-xs text-muted-foreground">{r.id}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <ModePill mode={r.activation} />
                          {r.tags.map((tg) => (
                            <span key={tg} className="tag">
                              {tg}
                            </span>
                          ))}
                          <span className="ml-auto flex gap-1" title={`Rendered for ${r.applied.map((id) => TARGET_META[id].label).join(', ') || '—'}`}>
                            {r.applied.map((id) => (
                              <i key={id} className={`size-1.5 rounded-full ${TARGET_META[id].dot}`} />
                            ))}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">{data.rules.length} rules</p>
          </>
        ) : null}
      </section>

      <section className="min-w-0 flex-1 overflow-auto" aria-label="Rule detail">
        {current ? (
          <RulePane key={current.id} rule={current} />
        ) : (
          <p className="p-6 text-[13px] text-muted-foreground">
            No rules yet. Add files under <span className="mono">registry/rules/</span>.
          </p>
        )}
      </section>
    </div>
  );
}
