'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Tag } from '@acc/ui/components/tag';
import { Button } from '@acc/ui/components/button';
import { Input } from '@acc/ui/components/input';
import { Card } from '@acc/ui/components/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { StatusBadge } from '@/components/common/status-badge';
import { SoonButton } from '@/components/common/soon-button';
import { Icon } from '@/components/common/icon';
import type { PromptsData, TargetKey } from '@/features/library/server/registry';
import { Avatar, TARGET_META } from './parts';

const COMMANDS: { id: TargetKey; cmd: (p: string) => string }[] = [
  { id: 'cursor', cmd: (p) => `/acc/${p}` },
  { id: 'kiro', cmd: (p) => `@acc ${p}` },
  { id: 'claude-code', cmd: (p) => `/mcp__acc__${p}` },
];

export function PromptsView({ data }: { data: PromptsData }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(data.prompts[0]?.id ?? '');
  const query = q.toLowerCase();
  const list = data.prompts.filter((p) => p.id.includes(query) || p.title.toLowerCase().includes(query));
  const p = data.prompts.find((x) => x.id === sel) ?? data.prompts[0];
  const on = (id: TargetKey) => data.enabled.includes(id);
  return (
    <div data-page="prompts" className="-m-6 flex h-[calc(100vh-3.25rem)]">
      <section className="flex w-[380px] shrink-0 flex-col border-r" aria-label="Prompt list">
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
          <Input className="w-full" placeholder="Filter by name or tag…" aria-label="Filter prompts" value={q} onChange={(e) => setQ(e.target.value)} />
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
      </section>

      <section className="min-w-0 flex-1 overflow-auto" aria-label="Prompt detail">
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
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Name</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead>Required</TableHead>
                        <TableHead>Default</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {p.args.map((a) => (
                        <TableRow key={a}>
                          <TableCell className="mono">{a}</TableCell>
                          <TableCell className="text-xs">string</TableCell>
                          <TableCell>
                            <span className="text-xs text-muted-foreground">optional</span>
                          </TableCell>
                          <TableCell className="mono text-xs text-muted-foreground">—</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <p className="px-4 py-3 text-[13px] text-muted-foreground">No arguments.</p>
                )}
              </Card>
              <Card size="flat" render={<section />} className="overflow-hidden">
                <div className="flex items-center justify-between border-b px-4 py-3">
                  <h3 className="text-[15px] font-semibold">Exposed as MCP prompt</h3>
                  <span className="mono text-xs text-muted-foreground">server: acc · prompts/list</span>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Agent</TableHead>
                      <TableHead>Slash command</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {COMMANDS.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell>
                          <span className="inline-flex items-center gap-2">
                            <Avatar id={c.id} />
                            {TARGET_META[c.id].label}
                          </span>
                        </TableCell>
                        <TableCell className="mono text-xs">{c.cmd(p.id)}</TableCell>
                        <TableCell>
                          {on(c.id) ? (
                            <StatusBadge kind="synced">
                              <Icon n="check" />
                              Available
                            </StatusBadge>
                          ) : (
                            <StatusBadge kind="disabled">
                              <Icon n="minus" />
                              Adapter off
                            </StatusBadge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell>
                        <span className="inline-flex items-center gap-2">
                          <Avatar id="codex" />
                          Codex
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        No MCP prompt support. Use tool <span className="mono">acc.get_prompt</span>
                      </TableCell>
                      <TableCell>
                        {on('codex') ? (
                          <StatusBadge kind="synced">
                            <Icon n="check" />
                            Available
                          </StatusBadge>
                        ) : (
                          <StatusBadge kind="disabled">
                            <Icon n="minus" />
                            Adapter off
                          </StatusBadge>
                        )}
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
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
      </section>
    </div>
  );
}
