'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Tag } from '@acc/ui/components/tag';
import { Button } from '@acc/ui/components/button';
import { StatusBadge } from '@/components/acc/status-badge';
import { SoonButton } from '@/components/acc/soon-button';
import { Icon } from '@/components/acc/icon';
import type { AgentsData, TargetKey } from '@/lib/data/registry';
import { Avatar, TARGET_META } from './parts';

type Support = 'yes' | 'no' | 'partial';
const SUPPORT: { id: TargetKey; sub: Support; output: string; mapped: string }[] = [
  { id: 'cursor', sub: 'no', output: '—', mapped: 'Profile text is added to the bootstrap rule as a role description' },
  { id: 'kiro', sub: 'yes', output: '.kiro/agents/<name>.json', mapped: 'name, prompt, tools, model hint' },
  { id: 'agents-md', sub: 'partial', output: 'AGENTS.md (roles section)', mapped: 'One line per role, no tool limits' },
  { id: 'claude-code', sub: 'yes', output: '.claude/agents/<name>.md', mapped: 'name, description, tools, model' },
  { id: 'codex', sub: 'no', output: '—', mapped: 'Falls back to the AGENTS.md roles section' },
];

export function AgentsView({ data }: { data: AgentsData }) {
  const [sel, setSel] = useState(data.agents[0]?.name ?? '');
  const a = data.agents.find((x) => x.name === sel) ?? data.agents[0];
  const on = (id: TargetKey) => data.enabled.includes(id);
  return (
    <div data-page="agents" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between gap-4">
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
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <section className="card overflow-hidden" aria-labelledby="h-list">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-list" className="text-[15px] font-semibold">
              Profiles
            </h2>
            <span className="text-xs text-muted-foreground">{data.agents.length} agents</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Name</th>
                  <th className="th">Tools</th>
                  <th className="th">Model hint</th>
                  <th className="th">Rendered for</th>
                </tr>
              </thead>
              <tbody>
                {data.agents.map((x) => {
                  const go = () => setSel(x.name);
                  return (
                    <tr
                      key={x.name}
                      className={`cursor-pointer ${x.name === a?.name ? 'bg-accent/60' : 'hover:bg-accent/50'}`}
                      tabIndex={0}
                      aria-selected={x.name === a?.name}
                      onClick={go}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          go();
                        }
                      }}
                    >
                      <td className="td">
                        <b className="mono font-medium">{x.name}</b>
                        <p className="text-xs text-muted-foreground">{x.description}</p>
                      </td>
                      <td className="td">
                        <span className="flex flex-wrap gap-1">
                          {x.tools.map((t) => (
                            <Tag key={t} className="mono">
                              {t}
                            </Tag>
                          ))}
                        </span>
                      </td>
                      <td className="td text-xs">{x.model ?? '—'}</td>
                      <td className="td">
                        <span className="text-xs text-muted-foreground">—</span>
                      </td>
                    </tr>
                  );
                })}
                {data.agents.length === 0 ? (
                  <tr>
                    <td className="td text-xs text-muted-foreground" colSpan={4}>
                      No agent profiles yet. Add files under <span className="mono">registry/agents/</span>.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card" aria-labelledby="h-det">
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
                    {a.model ?? '—'} <span className="text-xs text-muted-foreground">(a hint; each agent maps it to its own model)</span>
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
        </section>
      </div>

      <section className="card overflow-hidden" aria-labelledby="h-sup">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-sup" className="text-[15px] font-semibold">
            Support per adapter
          </h2>
          <Link href="/settings/ai-tools" className="text-xs text-primary hover:underline">
            Targets
          </Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Adapter</th>
                <th className="th">Subagents</th>
                <th className="th">Output</th>
                <th className="th">What is mapped</th>
                <th className="th">Adapter status</th>
              </tr>
            </thead>
            <tbody>
              {SUPPORT.map((s) => (
                <tr key={s.id} className={`${on(s.id) ? '' : 'opacity-80'} hover:bg-accent/50`}>
                  <td className="td">
                    <span className="inline-flex items-center gap-2">
                      <Avatar id={s.id} />
                      {TARGET_META[s.id].label}
                    </span>
                  </td>
                  <td className="td">
                    {s.sub === 'yes' ? (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        Supported
                      </StatusBadge>
                    ) : s.sub === 'partial' ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        Partial
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="disabled">
                        <Icon n="minus" />
                        Not supported
                      </StatusBadge>
                    )}
                  </td>
                  <td className={`td mono text-xs ${s.output === '—' ? 'text-muted-foreground' : ''}`}>{s.output}</td>
                  <td className="td text-xs text-muted-foreground">{s.mapped}</td>
                  <td className="td">
                    {on(s.id) ? (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        Enabled
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="disabled">
                        <Icon n="minus" />
                        Disabled
                      </StatusBadge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          Output formats come from each adapter&apos;s capability flags (<span className="mono">agents</span> in the Targets cards).
        </p>
      </section>
    </div>
  );
}
