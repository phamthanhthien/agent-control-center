import { AppLink as Link } from '@/components/common/AppLink';
import { useMemo } from 'react';
import { badgeVariants } from '@/components/ui/badge';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { BackLink } from '@/components/common/BackLink';
import { CopyButton } from '@/components/common/CopyButton';
import { SoonButton } from '@/components/common/SoonButton';
import { HintLine } from '@/hooks/useT';
import { Icon } from '@/components/common/Icon';
import { Tip } from '@/components/common/Tip';
import type { SkillDetail } from '@/services/api/types';
import { REGISTRY_DICT } from '@/features/library/dict';
import { Avatar, Markdown, ModeTag, TARGET_META, kb } from './Parts';
import { PropertyTable, type PropertyRow } from './PropertyTable';

type SkillFile = SkillDetail['files'][number];

const FILE_COLUMNS: DataTableColumnDef<SkillFile>[] = [
  {
    id: 'path',
    accessorFn: (f) => f.path,
    header: ({ column }) => <DataTableColumnHeader column={column}>Path</DataTableColumnHeader>,
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-1.5">
        <Icon n={row.original.script ? 'term' : 'file'} className="text-muted-foreground" />
        {row.original.path}
      </span>
    ),
    meta: { cellClassName: 'mono text-xs' },
  },
  { id: 'role', enableSorting: false, header: 'Role', cell: ({ row }) => row.original.role, meta: { cellClassName: 'text-xs text-muted-foreground' } },
  {
    id: 'size',
    accessorFn: (f) => f.bytes,
    sortDescFirst: true,
    header: ({ column }) => <DataTableColumnHeader column={column}>Size</DataTableColumnHeader>,
    cell: ({ row }) => kb(row.original.bytes),
    meta: { align: 'right', cellClassName: 'text-xs tabular-nums' },
  },
  {
    id: 'loaded',
    enableSorting: false,
    header: 'Loaded',
    cell: ({ row }) => <Tag>{row.original.always ? 'always with skill' : 'on demand'}</Tag>,
  },
];

/** Frontmatter keys in the order of the SKILL.md header. */
function skillFrontmatter(skill: SkillDetail['skill']): PropertyRow[] {
  return [
    { key: 'name', value: skill.name, valueClassName: 'mono', meaning: 'Folder name and id' },
    { key: 'description', value: skill.description, valueClassName: 'text-xs', meaning: 'What the agent reads to decide when to load it' },
    {
      key: 'invocation',
      value: <ModeTag mode={skill.invocation} />,
      meaning: (
        <>
          auto: agent picks it. manual: only when you call it
          <Tip k="rulemode" />
        </>
      ),
    },
    {
      key: 'tags',
      value: <span className="inline-flex gap-1">{skill.tags.length ? skill.tags.map((t) => <Tag key={t}>{t}</Tag>) : 'â€”'}</span>,
      meaning: 'Filters in the library',
    },
    { key: 'owner', value: 'â€”', meaning: 'Who maintains it' },
  ];
}

export function SkillView({ detail }: { detail: SkillDetail }) {
  const { skill } = detail;
  const frontmatter = useMemo(() => skillFrontmatter(skill), [skill]);
  return (
    <div data-page="skill" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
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
      </SectionMotion>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionMotion index={1} className="space-y-4 xl:col-span-2">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-fm">
            <div className="border-b px-4 py-3">
              <h2 id="h-fm" className="text-[15px] font-semibold">
                Frontmatter
              </h2>
              <HintLine t={REGISTRY_DICT['sk.fm']} />
            </div>
            <PropertyTable rows={frontmatter} />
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
                {detail.files.length} files Â· {kb(detail.totalBytes)}
              </span>
            </div>
            <DataTable layout="auto" density="compact" columns={FILE_COLUMNS} data={detail.files} getRowId={(f) => f.path} rowClassName="hover:bg-accent/50" />
          </Card>
        </SectionMotion>

        <SectionMotion index={2} className="space-y-4">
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
              {detail.delivery
                .filter((d) => d.enabled)
                .map((d) => (
                  <li key={d.id} className="space-y-1 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <Avatar id={d.id} />
                      <b className="font-medium">{TARGET_META[d.id].label}</b>
                      {d.kind === 'file' ? (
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
                    <p className="mono text-xs text-muted-foreground">{d.where}</p>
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
                Last used {detail.usage.lastUsed ?? 'â€”'}. Counts come from <span className="mono">mcp_calls</span> (metadata only).{' '}
                <Link href="/sessions" className="text-primary hover:underline">
                  Open Sessions
                </Link>
              </p>
            </div>
          </Card>
        </SectionMotion>
      </div>
    </div>
  );
}
