'use client';

import Link from 'next/link';
import { badgeVariants } from '@acc/ui/components/badge';
import { Tag } from '@acc/ui/components/tag';
import { cn } from '@acc/ui/lib/utils';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { StatusBadge } from '@/components/common/status-badge';
import { BackLink } from '@/components/common/back-link';
import { CopyButton } from '@/components/common/copy-button';
import { SoonButton } from '@/components/common/soon-button';
import { HintLine } from '@/lib/i18n/use-i18n';
import { Icon } from '@/components/common/icon';
import { Tip } from '@/components/common/tip';
import type { SkillDetail } from '@/features/library/server/registry';
import { REGISTRY_DICT } from '@/features/library/dict';
import { Avatar, Markdown, ModeTag, TARGET_META, kb } from './parts';

const KEY = 'mono text-xs text-muted-foreground';
const MEAN = 'text-xs text-muted-foreground';

export function SkillView({ detail }: { detail: SkillDetail }) {
  const { skill } = detail;
  return (
    <div data-page="skill" className="mx-auto max-w-[1440px] space-y-4">
      <Card size="flat" render={<section />} className="p-5" aria-labelledby="h-skill">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <BackLink />
            <div className="flex flex-wrap items-center gap-3">
              <h1 id="h-skill" className="mono text-xl font-semibold">
                {skill.name}
              </h1>
              <ModeTag mode={skill.invocation} />
              <Tip k="rulesver" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'mono')}>
                v{detail.rulesVersion}
              </Tip>
            </div>
            <p className="max-w-2xl text-[13px] text-muted-foreground">{skill.description}</p>
            <p className="mono flex items-center gap-1.5 text-xs text-muted-foreground">
              {skill.path}
              <CopyButton text={skill.path} />
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <SoonButton hint="Coming later: skill authoring in the UI. Edit the files in registry/skills/.">
              <Icon n="file" />
              Edit skill<Tag className="ml-1">Coming later</Tag>
            </SoonButton>
            <Button variant="secondary" render={<a href={`vscode://file/${detail.folder}`} />} nativeButton={false}>
              <Icon n="ext" />
              Open folder
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-fm">
            <div className="border-b px-4 py-3">
              <h2 id="h-fm" className="text-[15px] font-semibold">
                Frontmatter
              </h2>
              <HintLine t={REGISTRY_DICT['sk.fm']} />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-40">Key</TableHead>
                  <TableHead>Value</TableHead>
                  <TableHead>Meaning</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow>
                  <TableCell className={KEY}>name</TableCell>
                  <TableCell className="mono">{skill.name}</TableCell>
                  <TableCell className={MEAN}>Folder name and id</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className={KEY}>description</TableCell>
                  <TableCell className="text-xs">{skill.description}</TableCell>
                  <TableCell className={MEAN}>What the agent reads to decide when to load it</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className={KEY}>invocation</TableCell>
                  <TableCell>
                    <ModeTag mode={skill.invocation} />
                  </TableCell>
                  <TableCell className={MEAN}>
                    auto: agent picks it. manual: only when you call it
                    <Tip k="rulemode" />
                  </TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className={KEY}>tags</TableCell>
                  <TableCell>
                    <span className="inline-flex gap-1">{skill.tags.length ? skill.tags.map((t) => <Tag key={t}>{t}</Tag>) : '—'}</span>
                  </TableCell>
                  <TableCell className={MEAN}>Filters in the library</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell className={KEY}>owner</TableCell>
                  <TableCell>—</TableCell>
                  <TableCell className={MEAN}>Who maintains it</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-md">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-md" className="text-[15px] font-semibold">
                  SKILL.md
                </h2>
                <HintLine t={REGISTRY_DICT['sk.md']} />
              </div>
              <Tag>Rendered markdown</Tag>
            </div>
            <Markdown html={detail.bodyHtml} className="max-w-[72ch] space-y-3 p-5 text-sm leading-6" />
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-files">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-files" className="text-[15px] font-semibold">
                  Files in the skill folder
                </h2>
                <HintLine t={REGISTRY_DICT['sk.files']} />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {detail.files.length} files · {kb(detail.totalBytes)}
              </span>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Path</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Loaded</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.files.map((f) => (
                  <TableRow key={f.path} className="hover:bg-accent/50">
                    <TableCell className="mono text-xs">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon n={f.script ? 'term' : 'file'} className="text-muted-foreground" />
                        {f.path}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{f.role}</TableCell>
                    <TableCell className="text-right text-xs tabular-nums">{kb(f.bytes)}</TableCell>
                    <TableCell>
                      <Tag>{f.always ? 'always with skill' : 'on demand'}</Tag>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </div>

        <div className="space-y-4">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-del">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-del" className="text-[15px] font-semibold">
                  Who receives it
                </h2>
                <HintLine t={REGISTRY_DICT['sk.del']} />
              </div>
              <Link href="/settings/ai-tools" className="shrink-0 text-xs text-primary hover:underline">
                Targets
              </Link>
            </div>
            <ul className="divide-y text-[13px]">
              {detail.delivery.map((d) => (
                <li key={d.id} className={`space-y-1 px-4 py-2.5 ${d.enabled ? '' : 'opacity-80'}`}>
                  <div className="flex items-center gap-2">
                    <Avatar id={d.id} />
                    <b className="font-medium">{TARGET_META[d.id].label}</b>
                    {!d.enabled ? (
                      <StatusBadge kind="disabled" className="ml-auto">
                        <Icon n="minus" />
                        Adapter off
                      </StatusBadge>
                    ) : d.kind === 'file' ? (
                      <Tip k="via_file" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'ml-auto')}>
                        <Icon n="file" className="size-3" />
                        file
                      </Tip>
                    ) : (
                      <Tag className="ml-auto">
                        <Icon n="server" className="size-3" />
                        MCP
                      </Tag>
                    )}
                  </div>
                  <p className="mono text-xs text-muted-foreground">
                    {d.where}
                    {d.enabled ? '' : ' when enabled'}
                  </p>
                </li>
              ))}
            </ul>
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-use">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-use" className="text-[15px] font-semibold">
                  MCP usage
                </h2>
                <HintLine t={REGISTRY_DICT['sk.use']} />
              </div>
              <Tag>Phase 2 data</Tag>
            </div>
            <div className="space-y-3 p-4">
              <div className="flex items-end justify-between">
                <div>
                  <p className="lbl">Calls, last 30 days</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{detail.usage.calls}</p>
                </div>
                <svg viewBox="0 0 120 32" className="h-8 w-28" role="img" aria-label="Sparkline of daily calls, no data yet">
                  <polyline points="0,30 120,30" fill="none" stroke="var(--chart-1)" strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
              </div>
              <p className="text-xs text-muted-foreground">
                Last used {detail.usage.lastUsed ?? '—'}. Counts come from <span className="mono">mcp_calls</span> (metadata only).{' '}
                <Link href="/sessions" className="text-primary hover:underline">
                  Open Sessions
                </Link>
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
