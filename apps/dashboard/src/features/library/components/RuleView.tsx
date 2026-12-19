import { AppLink as Link } from '@/components/common/AppLink';
import { useMemo, useState } from 'react';
import { badgeVariants } from '@/components/ui/badge';
import { Tag } from '@/components/ui/tag';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { BackLink } from '@/components/common/BackLink';
import { CopyButton } from '@/components/common/CopyButton';
import { SoonButton } from '@/components/common/SoonButton';
import { HintLine } from '@/hooks/useT';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Tip } from '@/components/common/Tip';
import type { RuleDetail } from '@/services/api/types';
import { REGISTRY_DICT } from '@/features/library/dict';
import { Segmented } from '@/components/common/Segmented';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { useAuditText } from '../hooks/useAuditText';
import { AuditPanel } from './AuditPanel';
import { Markdown, ModeTag } from './Parts';
import { PropertyTable, type PropertyRow } from './PropertyTable';

const SEG = [
  ['cursor', 'Cursor .mdc', 'cursor'],
  ['kiro', 'Kiro steering', 'kiro'],
  ['claude', 'Claude', 'claude-code'],
  ['codex', 'Codex', 'codex'],
  ['agents', 'AGENTS.md', 'agents-md'],
] as const;

type RuleWorkspace = RuleDetail['workspaces'][number];

function WorkspaceStatus({ status }: { status: RuleWorkspace['status'] }) {
  if (status === 'drift')
    return (
      <StatusBadge kind="drift" tip="st_drift">
        <Icon n="alert" />
        Drift
      </StatusBadge>
    );
  if (status === 'synced')
    return (
      <StatusBadge kind="synced" tip="st_synced">
        <Icon n="check" />
        Synced
      </StatusBadge>
    );
  if (status === 'error')
    return (
      <StatusBadge kind="error" tip="st_error">
        <Icon n="x" />
        Error
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled" tip="st_disabled">
      <Icon n="minus" />
      Not synced
    </StatusBadge>
  );
}

const WORKSPACE_COLUMNS: DataTableColumnDef<RuleWorkspace>[] = [
  {
    id: 'workspace',
    accessorFn: (w) => w.id,
    header: ({ column }) => <DataTableColumnHeader column={column}>Workspace</DataTableColumnHeader>,
    cell: ({ row }) => (
      <Link href={`/workspaces/${row.original.id}`} className="mono hover:underline">
        <R kind="repo">{row.original.id}</R>
      </Link>
    ),
  },
  {
    id: 'via',
    enableSorting: false,
    // The glossary tip is a button of its own, so this header stays plain.
    header: () => (
      <>
        Delivered
        <Tip k="via" />
      </>
    ),
    cell: ({ row }) => {
      const w = row.original;
      return w.via ? (
        <Tip k={`via_${w.via}`} className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
          <Icon n={w.via === 'file' ? 'file' : 'server'} className="size-3" />
          {w.via}
        </Tip>
      ) : (
        <span className="text-xs text-muted-foreground">â€”</span>
      );
    },
  },
  { id: 'status', enableSorting: false, header: 'Status', cell: ({ row }) => <WorkspaceStatus status={row.original.status} /> },
];

/** Frontmatter keys in the order of the rule file header. */
function ruleFrontmatter(detail: RuleDetail): PropertyRow[] {
  const { rule } = detail;
  return [
    { key: 'id', value: rule.id, valueClassName: 'mono', meaning: 'Stable id, used in overrides and MCP' },
    {
      key: 'mode',
      value: <ModeTag mode={rule.activation} />,
      meaning: (
        <>
          always / glob / auto / manual
          <Tip k="rulemode" />
        </>
      ),
    },
    { key: 'globs', value: rule.globs.join(', ') || 'â€”', valueClassName: 'mono text-xs', meaning: 'Files that trigger the rule (mode glob)' },
    {
      key: 'scope',
      value: (
        <span className="inline-flex items-center gap-1">
          <Icon n="folder" />
          {rule.scope}
        </span>
      ),
      meaning: (
        <>
          workspace or user
          <Tip k="scope" />
        </>
      ),
    },
    { key: 'layer', value: 'â€”', meaning: 'Lower layers cannot override locked rules above them' },
    {
      key: 'critical',
      value: String(rule.critical),
      meaning: (
        <>
          true writes the file even in hybrid mode
          <Tip k="flag_critical" />
        </>
      ),
    },
    {
      key: 'locked',
      value: String(rule.locked),
      meaning: (
        <>
          true blocks overrides by lower layers
          <Tip k="flag_locked" />
        </>
      ),
    },
    {
      key: 'version',
      value: (
        <>
          {detail.rulesVersion} <span className="text-xs text-muted-foreground">(since {rule.since ?? 'â€”'})</span>
        </>
      ),
      valueClassName: 'mono',
      meaning: 'Rule set release that last changed it',
    },
    { key: 'owner', value: rule.owner ?? 'â€”', meaning: 'Who maintains it' },
    {
      key: 'tags',
      value: <span className="inline-flex gap-1">{rule.tags.length ? rule.tags.map((t) => <Tag key={t}>{t}</Tag>) : 'â€”'}</span>,
      meaning: 'Filters in the library',
    },
  ];
}

export function RuleView({ detail }: { detail: RuleDetail }) {
  const { rule } = detail;
  const audit = useAuditText();
  const frontmatter = useMemo(() => ruleFrontmatter(detail), [detail]);
  // One segment per adapter that is switched on; an adapter that is off has no tab.
  const enabled = useEnabledAgents();
  const segs = SEG.filter(([, , target]) => enabled.hasTarget(target));
  const [picked, setK] = useState<(typeof SEG)[number][0]>('cursor');
  const k = segs.find(([id]) => id === picked)?.[0] ?? segs[0]?.[0];
  const out = k ? rule.outputs[k] : undefined;
  return (
    <div data-page="rule" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0}>
        <Card size="flat" render={<section />} className="p-5" aria-labelledby="h-rule">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <BackLink />
              <h1 id="h-rule" className="text-xl font-semibold">
                {rule.title}
              </h1>
              <p className="mono flex items-center gap-1.5 text-xs text-muted-foreground">
                {rule.path}
                <CopyButton text={rule.path} />
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <ModeTag mode={rule.activation} />
                <Tip k="scope" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
                  scope: {rule.scope}
                </Tip>
                <Tag>layer: â€”</Tag>
                <Tip k="rulesver" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'mono')}>
                  since {rule.since ?? 'â€”'}
                </Tip>
                <Tip k="rulesver" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'mono')}>
                  v{detail.rulesVersion}
                </Tip>
                <StatusBadge kind="synced">
                  <Icon n="check" />
                  Frontmatter valid
                </StatusBadge>
              </div>
            </div>
            <div className="flex flex-col items-end gap-2">
              <div className="flex flex-wrap justify-end gap-2">
                <SoonButton hint="Coming later: rule authoring in the UI. Phase 1 is read-only; edit the file in registry/rules/.">
                  <Icon n="file" />
                  Edit rule<Tag className="ml-1">Coming later</Tag>
                </SoonButton>
                <Button variant="secondary" render={<a href={rule.editorUrl} />} nativeButton={false}>
                  <Icon n="ext" />
                  Open in editor
                </Button>
              </div>
              <p className="max-w-xs text-right text-xs text-muted-foreground">
                Rules live in git under <span className="mono">registry/</span>. Edit the file, commit, then release a new{' '}
                <span className="mono">rules@x.y.z</span>.
              </p>
            </div>
          </div>
        </Card>
      </SectionMotion>

      <div className="grid gap-4 xl:grid-cols-3">
        <SectionMotion index={1} className="space-y-4 xl:col-span-2">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-fm">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-fm" className="text-[15px] font-semibold">
                  Frontmatter
                </h2>
                <HintLine t={REGISTRY_DICT['rl.fm']} />
              </div>
              <span className="text-xs text-muted-foreground">
                Validated with the <span className="mono">@acc/core</span> schema
              </span>
            </div>
            <PropertyTable rows={frontmatter} />
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-body">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-body" className="text-[15px] font-semibold">
                  Body
                </h2>
                <HintLine t={REGISTRY_DICT['rl.body']} />
              </div>
              <Tag>Rendered markdown</Tag>
            </div>
            <Markdown html={rule.bodyHtml} className="max-w-[72ch] space-y-3 p-5 text-sm leading-6" />
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-audit">
            <div className="border-b px-4 py-3">
              <h2 id="h-audit" className="text-[15px] font-semibold">
                {audit('au.rule.title')}
              </h2>
              <p className="text-xs text-muted-foreground">{audit('au.rule.sub')}</p>
            </div>
            <div className="p-4">
              <AuditPanel rule={rule.id} workspaces={detail.workspaces.map((w) => w.id)} initialWorkspace={detail.workspaces.find((w) => w.via)?.id ?? null} />
            </div>
          </Card>

          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-out">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <h2 id="h-out" className="text-[15px] font-semibold">
                  Rendered output per adapter
                </h2>
                <HintLine t={REGISTRY_DICT['rl.out']} />
              </div>
              {k ? (
                <Segmented
                  role="tablist"
                  aria-label="Adapter"
                  value={k}
                  onValueChange={(next) => setK(next as (typeof SEG)[number][0])}
                  options={segs.map(([id, label]) => ({ value: id, label }))}
                />
              ) : null}
            </div>
            {out ? (
              <>
                <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2">
                  <Icon n="file" className="text-muted-foreground" />
                  <span className="mono text-xs">{out.path}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{out.note}</span>
                </div>
                <pre className="mono overflow-x-auto p-4 text-[12.5px] leading-5" tabIndex={0}>
                  {out.content}
                </pre>
              </>
            ) : (
              <p className="px-4 py-3 text-[13px] text-muted-foreground">No adapter is switched on. Turn one on in Settings &gt; AI tools to see its output.</p>
            )}
          </Card>
        </SectionMotion>

        <SectionMotion index={2} className="space-y-4">
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-ap">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-ap" className="text-[15px] font-semibold">
                  Where it applies
                </h2>
                <HintLine t={REGISTRY_DICT['rl.ap']} />
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {detail.receiving} of {detail.workspaces.length} workspaces
              </span>
            </div>
            <DataTable
              layout="auto"
              density="compact"
              columns={WORKSPACE_COLUMNS}
              data={detail.workspaces}
              getRowId={(w) => w.id}
              rowClassName={(w) => (w.via ? 'hover:bg-accent/50' : 'opacity-80')}
              empty="No workspaces registered yet."
            />
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              {deliveryReason(detail.rule)} <span className="mono">auto</span> and <span className="mono">manual</span> rules go through MCP in hybrid mode.
            </p>
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-lint">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-lint" className="text-[15px] font-semibold">
                  Checks
                </h2>
                <HintLine t={REGISTRY_DICT['rl.lint']} />
              </div>
              <span className="mono text-xs text-muted-foreground">acc lint</span>
            </div>
            <ul className="divide-y text-[13px]">
              {detail.checks.map((c, i) => (
                <li key={i} className="flex items-center gap-2 px-4 py-2">
                  <Icon n={c.ok ? 'check' : 'minus'} className={c.ok ? 'text-synced' : 'text-disabled'} />
                  {c.text}
                  {c.mono ? (
                    <span className="mono">
                      <R kind="repo">{c.mono}</R>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>

          <Card size="flat" render={<section />} aria-labelledby="h-hist">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <div>
                <h2 id="h-hist" className="text-[15px] font-semibold">
                  History
                </h2>
                <HintLine t={REGISTRY_DICT['rl.hist']} />
              </div>
              <Link href="/library/versions" className="shrink-0 text-xs text-primary hover:underline">
                All releases
              </Link>
            </div>
            <ol className="divide-y text-[13px]">
              {detail.history.map((h, i) => (
                <li key={h.hash} className="px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Tag className={cn('mono', i === 0 ? 'text-foreground' : undefined)}>{h.hash}</Tag>
                    <span className="text-xs text-muted-foreground">{h.ago}</span>
                    {h.added !== null ? (
                      <span className="mono ml-auto text-xs">
                        <span className="text-diff-add">+{h.added}</span>
                        {h.removed ? <span className="text-diff-del"> âˆ’{h.removed}</span> : null}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{h.subject}</p>
                </li>
              ))}
              {detail.history.length === 0 ? <li className="px-4 py-2.5 text-xs text-muted-foreground">No commits yet for this file.</li> : null}
            </ol>
          </Card>
        </SectionMotion>
      </div>
    </div>
  );
}

/** Why this rule is delivered as a file (sentence from rule-detail.html, made true for the rule shown). */
function deliveryReason(rule: { critical: boolean; activation: string }) {
  const file = <span className="mono">file</span>;
  if (rule.critical) return <>Delivery is {file} because the rule is critical;</>;
  if (rule.activation === 'always') return <>Delivery is {file} because the rule is always on;</>;
  if (rule.activation === 'glob') return <>Delivery is {file} because the rule has globs;</>;
  return <>Delivery is {file} only in full mode;</>;
}
