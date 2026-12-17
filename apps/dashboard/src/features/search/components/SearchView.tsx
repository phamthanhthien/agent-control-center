import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { AppLink } from '@/components/common/AppLink';
import { Fragment, useState } from 'react';
import { Tag } from '@/components/ui/tag';
import { Button } from '@/components/ui/button';
import { FormSelect } from '@/components/common/FormSelect';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/common/EmptyState';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Icon } from '@/components/common/Icon';
import { useT } from '@/hooks/useT';
import { useRedact } from '@/components/common/Redact';
import { PaletteList } from '@/components/layout/CommandPalette';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';
import { agentLabel } from '@/lib/agents';
import type { SearchDoc } from '@/features/search/lib/search-docs';
import type { SearchEntry } from '@/services/api/types';

const KINDS = { all: 'All', rule: 'Rules', skill: 'Skills', prompt: 'Prompts', agent: 'Agents', workspace: 'Workspaces' } as const;
type Kind = keyof typeof KINDS;

function Hl({ s, q }: { s: string; q: string }) {
  if (!q) return <>{s}</>;
  const parts = s.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return <>{parts.map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>))}</>;
}

export function SearchView({
  docs,
  entries,
  initialQ,
  onQueryChange,
}: {
  docs: SearchDoc[];
  entries: SearchEntry[];
  initialQ: string;
  onQueryChange: (q: string) => void;
}) {
  const t = useT();
  const redactText = useRedact();
  const [q, setQ] = useState(initialQ);
  const [kind, setKind] = useState<Kind>('all');
  const [refineMode, setRefineMode] = useState('any');
  const [refineScope, setRefineScope] = useState('any');
  const [refineAdapter, setRefineAdapter] = useState('any');
  // The adapter facet lists the adapters that are switched on.
  const enabledAgents = useEnabledAgents();
  const query = q.trim();
  const match = (r: SearchDoc) => `${r.id} ${r.desc}`.toLowerCase().includes(query.toLowerCase());
  const count = (k: Kind) => docs.filter((r) => (k === 'all' || r.kind === k) && match(r)).length;
  const rows = docs.filter((r) => (kind === 'all' || r.kind === kind) && match(r));
  const show = (_r: SearchDoc, s: string) => redactText(s);

  function onQuery(value: string) {
    setQ(value);
    const next = value.trim();
    onQueryChange(next);
  }

  return (
    <div data-page="search" className="mx-auto max-w-[1100px] space-y-4">
      <SectionMotion index={0}>
        <h1 className="text-xl font-semibold">Search</h1>
        <p className="text-[13px] text-muted-foreground">
          Rules, skills, prompts, agents and workspaces in one list. Shortcut: <span className="kbd">/</span> to focus, <span className="kbd">⌘K</span> for the
          palette.
        </p>
      </SectionMotion>

      <SectionMotion index={1}>
        <Card size="flat" className="space-y-3 p-4">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Icon n="search" className="pointer-events-none absolute top-2.5 left-3 text-muted-foreground" />
              <Input
                id="q"
                data-search
                className="h-9 w-full pl-9"
                value={q}
                onChange={(e) => onQuery(e.target.value)}
                aria-label="Search query"
                autoComplete="off"
              />
            </div>
            <Button type="button" variant="secondary" size="lg" id="live" onClick={() => document.getElementById('acc-pal-open')?.click()}>
              <Icon n="command" />
              Open palette<span className="kbd ml-1">⌘K</span>
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2" id="kinds" role="group" aria-label="Filter by type">
            <ToggleGroup
              value={[kind]}
              onValueChange={(next) => {
                const picked = next[0];
                if (picked) setKind(picked as Kind);
              }}
              spacing={2}
              className="flex-wrap"
              aria-label="Filter by type"
            >
              {(Object.keys(KINDS) as Kind[]).map((k) => (
                <ToggleGroupItem
                  key={k}
                  value={k}
                  variant="outline"
                  size="sm"
                  data-k={k}
                  className="h-7 gap-1.5 rounded-full px-2.5 text-[12.5px] font-normal text-muted-foreground aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-foreground"
                >
                  {KINDS[k]}
                  <span className="tabular-nums">{count(k)}</span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Refine:</span>
            <Label className="inline-flex items-center gap-1.5">
              Mode
              <FormSelect
                value={refineMode}
                size="sm"
                triggerClassName="h-7 text-xs"
                aria-label="Mode"
                onValueChange={setRefineMode}
                options={['any', 'always', 'glob', 'auto', 'manual'].map((x) => ({ value: x, label: x }))}
              />
            </Label>
            <Label className="inline-flex items-center gap-1.5">
              Scope
              <FormSelect
                value={refineScope}
                size="sm"
                triggerClassName="h-7 text-xs"
                aria-label="Scope"
                onValueChange={setRefineScope}
                options={['any', 'workspace', 'user'].map((x) => ({ value: x, label: x }))}
              />
            </Label>
            <Label className="inline-flex items-center gap-1.5">
              Adapter
              <FormSelect
                value={refineAdapter}
                size="sm"
                triggerClassName="h-7 text-xs"
                aria-label="Adapter"
                onValueChange={setRefineAdapter}
                options={['any', ...enabledAgents.targets.map(agentLabel)].map((x) => ({ value: x, label: x }))}
              />
            </Label>
            <span className="ml-auto" id="count" aria-live="polite">
              {rows.length} result{rows.length === 1 ? '' : 's'}
            </span>
          </div>
        </Card>
      </SectionMotion>

      <SectionMotion index={2}>
        <Card size="flat" render={<section />} className="divide-y overflow-hidden" id="results" aria-label="Results">
          {rows.length ? (
            rows.map((r) => (
              <AppLink
                key={`${r.kind}:${r.id}`}
                href={r.href}
                className="flex items-start gap-3 px-4 py-3 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
              >
                <span className="mt-0.5 grid size-7 place-items-center rounded-md border bg-muted text-muted-foreground">
                  <Icon n={r.icon} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <b className="mono text-[13px]">
                      <Hl s={show(r, r.id)} q={query} />
                    </b>
                    <Tag>{r.kind}</Tag>
                  </span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    <Hl s={show(r, r.desc)} q={query} />
                  </span>
                </span>
                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                  {r.tags.map((tag) => (
                    <Tag key={tag}>{tag}</Tag>
                  ))}
                </span>
              </AppLink>
            ))
          ) : (
            <EmptyState
              icon="search"
              tone="bg-muted text-muted-foreground"
              title={`No results for “${query}”.`}
              text="Try a rule id, a tag or a workspace name."
              className="grid place-items-center gap-2 px-4 py-12 text-center"
            />
          )}
        </Card>
      </SectionMotion>

      {/* Palette open state */}
      <SectionMotion as="section" index={3} aria-labelledby="h-pal">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="h-pal" className="text-[15px] font-semibold">
            Command palette, open state
          </h2>
          <span className="text-xs text-muted-foreground">
            What <span className="kbd">⌘K</span> shows on any page. Arrow keys move, Enter opens, Esc closes.
          </span>
        </div>
        <div className="overlay-frame">
          <div className="panel w-[min(36rem,100%)]" id="pal">
            <div className="flex items-center gap-2 border-b px-3">
              <Icon n="search" className="text-muted-foreground" />
              <Input
                className="h-11 flex-1 rounded-none border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
                placeholder={t('pal_ph')}
                defaultValue={initialQ}
                aria-label={t('search')}
                autoComplete="off"
              />
              <span className="kbd">Esc</span>
            </div>
            <div id="acc-pal-list" role="listbox" className="max-h-80 overflow-auto pb-2">
              <PaletteList entries={entries} query={initialQ} sel={0} />
            </div>
            <div className="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">{t('pal_hint')}</div>
          </div>
        </div>
      </SectionMotion>
    </div>
  );
}
