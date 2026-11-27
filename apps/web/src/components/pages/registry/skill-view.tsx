'use client';

import Link from 'next/link';
import { badgeVariants } from '@acc/ui/components/badge';
import { Tag } from '@acc/ui/components/tag';
import { cn } from '@acc/ui/lib/utils';
import { Button } from '@acc/ui/components/button';
import { StatusBadge } from '@/components/acc/status-badge';
import { BackLink } from '@/components/acc/back-link';
import { CopyButton } from '@/components/acc/confirm';
import { SoonButton } from '@/components/acc/soon-button';
import { HintLine } from '@/components/acc/i18n';
import { Icon } from '@/components/acc/icon';
import { Tip } from '@/components/acc/tip';
import type { SkillDetail } from '@/lib/data/registry';
import { REGISTRY_DICT } from '@/lib/dict/registry';
import { Avatar, Markdown, ModeTag, TARGET_META, kb } from './parts';

const KEY = 'td mono text-xs text-muted-foreground';
const MEAN = 'td text-xs text-muted-foreground';

export function SkillView({ detail }: { detail: SkillDetail }) {
  const { skill } = detail;
  return (
    <div data-page="skill" className="mx-auto max-w-[1440px] space-y-4">
      <section className="card p-5" aria-labelledby="h-skill">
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
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <section className="card overflow-hidden" aria-labelledby="h-fm">
            <div className="border-b px-4 py-3">
              <h2 id="h-fm" className="text-[15px] font-semibold">
                Frontmatter
              </h2>
              <HintLine t={REGISTRY_DICT['sk.fm']} />
            </div>
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th w-40">Key</th>
                  <th className="th">Value</th>
                  <th className="th">Meaning</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className={KEY}>name</td>
                  <td className="td mono">{skill.name}</td>
                  <td className={MEAN}>Folder name and id</td>
                </tr>
                <tr>
                  <td className={KEY}>description</td>
                  <td className="td text-xs">{skill.description}</td>
                  <td className={MEAN}>What the agent reads to decide when to load it</td>
                </tr>
                <tr>
                  <td className={KEY}>invocation</td>
                  <td className="td">
                    <ModeTag mode={skill.invocation} />
                  </td>
                  <td className={MEAN}>
                    auto: agent picks it. manual: only when you call it
                    <Tip k="rulemode" />
                  </td>
                </tr>
                <tr>
                  <td className={KEY}>tags</td>
                  <td className="td">
                    <span className="inline-flex gap-1">{skill.tags.length ? skill.tags.map((t) => <Tag key={t}>{t}</Tag>) : '—'}</span>
                  </td>
                  <td className={MEAN}>Filters in the library</td>
                </tr>
                <tr>
                  <td className={KEY}>owner</td>
                  <td className="td">—</td>
                  <td className={MEAN}>Who maintains it</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="card" aria-labelledby="h-md">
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
          </section>

          <section className="card overflow-hidden" aria-labelledby="h-files">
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
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Path</th>
                  <th className="th">Role</th>
                  <th className="th text-right">Size</th>
                  <th className="th">Loaded</th>
                </tr>
              </thead>
              <tbody>
                {detail.files.map((f) => (
                  <tr key={f.path} className="hover:bg-accent/50">
                    <td className="td mono text-xs">
                      <span className="inline-flex items-center gap-1.5">
                        <Icon n={f.script ? 'term' : 'file'} className="text-muted-foreground" />
                        {f.path}
                      </span>
                    </td>
                    <td className="td text-xs text-muted-foreground">{f.role}</td>
                    <td className="td text-right text-xs tabular-nums">{kb(f.bytes)}</td>
                    <td className="td">
                      <Tag>{f.always ? 'always with skill' : 'on demand'}</Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>

        <div className="space-y-4">
          <section className="card overflow-hidden" aria-labelledby="h-del">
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
          </section>

          <section className="card" aria-labelledby="h-use">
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
          </section>
        </div>
      </div>
    </div>
  );
}
