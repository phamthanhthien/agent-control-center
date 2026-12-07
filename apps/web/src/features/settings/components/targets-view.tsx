'use client';

import { useState, useTransition } from 'react';
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@acc/ui/components/radio-group';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Confirm } from '@/components/common/confirm';
import { HintLine } from '@/lib/i18n/use-i18n';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { StatusBadge } from '@/components/common/status-badge';
import { StatusSwitch } from '@/components/common/status-switch';
import { Tip } from '@/components/common/tip';
import { Tag } from '@acc/ui/components/tag';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { cn } from 'cn';
import { Card as Surface } from '@acc/ui/components/card';
import { toggleTarget } from '@/lib/server/actions';
import { HINTS } from '@/lib/i18n/integrations';
import type { TargetCard, TargetsData } from '@/lib/server/integrations';

const CHART: Record<number, string> = {
  1: 'bg-chart-1/20 text-foreground dark:text-chart-1',
  2: 'bg-chart-2/20 text-foreground dark:text-chart-2',
  3: 'bg-chart-3/20 text-foreground dark:text-chart-3',
  4: 'bg-chart-4/20 text-foreground dark:text-chart-4',
  5: 'bg-chart-5/20 text-foreground dark:text-chart-5',
};

function Switch({ card, on, setOn }: { card: TargetCard; on: boolean; setOn: (on: boolean) => void }) {
  const [, start] = useTransition();
  const label = `Enable ${card.name}`;
  const control = (
    <StatusSwitch
      checked={on}
      aria-label={label}
      onCheckedChange={
        on
          ? undefined
          : (next) => {
              if (!next) return;
              setOn(true);
              start(async () => void (await toggleTarget(card.id, true)));
            }
      }
    />
  );
  if (!on) return control;
  return (
    <Confirm k="disableTarget" cli={`acc target disable ${card.id}`} action={() => toggleTarget(card.id, false)} onOk={() => setOn(false)} trigger={control} />
  );
}

function TargetStatus({ card, on }: { card: TargetCard; on: boolean }) {
  if (!on)
    return (
      <StatusBadge kind="disabled" tip="st_disabled">
        <Icon n="minus" />
        Disabled
      </StatusBadge>
    );
  if (card.drift > 0)
    return (
      <StatusBadge kind="drift">
        <Icon n="alert" />
        Drift {card.drift}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="synced" tip="st_synced">
      <Icon n="check" />
      Synced
    </StatusBadge>
  );
}

function Card({ card, onRemove }: { card: TargetCard; onRemove: (card: TargetCard) => void }) {
  const [on, setOn] = useState(card.enabled);
  const off = !on;
  return (
    <Surface size="flat" render={<article />} className={cn('p-4', off && 'border-dashed')} aria-label={`${card.name} adapter${off ? ', disabled' : ''}`}>
      <div className="flex items-start gap-3">
        <span
          className={`grid size-9 place-items-center rounded-md font-semibold ${card.chart ? CHART[card.chart] : 'border border-dashed text-muted-foreground'}`}
        >
          {card.letter}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">
            {card.name}
            {card.custom ? <Tag className="ml-1"> custom</Tag> : null}
          </h2>
          <p className="mono text-xs text-muted-foreground">{card.meta}</p>
        </div>
        <Switch card={card} on={on} setOn={setOn} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {card.tags.map((tag) => (
          <Tag key={tag.label} active={tag.on && !off}>
            {tag.label}
          </Tag>
        ))}
      </div>
      <dl className={`mt-3 grid grid-cols-2 gap-y-1 text-xs ${off ? 'text-muted-foreground' : ''}`.trim()}>
        {card.rows.map((row) => (
          <RowPair key={row.label} row={row} off={off} />
        ))}
      </dl>
      <div className="mt-3 flex items-center gap-2 border-t pt-3">
        <TargetStatus card={card} on={on} />
        <span className="ml-auto" />
        {card.custom ? (
          <Button type="button" variant="destructive" onClick={() => onRemove(card)}>
            <Icon n="trash" />
            Remove
          </Button>
        ) : off ? (
          card.offByDefault ? (
            <span className="ml-auto text-xs text-muted-foreground">off by default (T3)</span>
          ) : null
        ) : (
          <Button type="button" variant="ghost" className="px-2" aria-label="Configure">
            <Icon n="dots" />
          </Button>
        )}
      </div>
    </Surface>
  );
}

function RowPair({ row, off }: { row: TargetCard['rows'][number]; off: boolean }) {
  return (
    <>
      <dt className={off ? undefined : 'text-muted-foreground'}>{row.label}</dt>
      <dd
        className={
          [row.mono ? 'mono' : '', row.truncate ? 'truncate' : '', row.label === 'Workspaces' && !off ? 'tabular-nums' : ''].filter(Boolean).join(' ') ||
          undefined
        }
      >
        {row.value}
      </dd>
    </>
  );
}

const SOURCES = [
  ['Built-in', 'cursor, kiro, …'],
  ['Local file', './adapters/x.ts'],
  ['npm', 'pinned version'],
] as const;

export function TargetsView({ data }: { data: TargetsData }) {
  const [addOpen, setAddOpen] = useState(false);
  const [rmOpen, setRmOpen] = useState(false);
  const [removing, setRemoving] = useState<TargetCard | null>(null);
  const [source, setSource] = useState(0);
  const { cards, matrix } = data;
  return (
    <div data-page="targets" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-xl font-semibold">
            Targets
            <Tip k="adapter" />
          </h1>
          <p className="text-[13px] text-muted-foreground">
            Adapters render canonical artifacts into each tool&apos;s format. Source of truth: <span className="mono">acc.config.yaml › targets</span>
          </p>
          <HintLine t={HINTS['tg.page']} />
        </div>
        <div className="flex gap-2">
          <span className="mono hidden self-center text-xs text-muted-foreground lg:inline">acc target add &lt;id&gt;</span>
          <Button type="button" variant="default" onClick={() => setAddOpen(true)}>
            <Icon n="plus" />
            Add adapter
          </Button>
        </div>
      </div>

      <Highlight hover className="rounded-lg bg-accent/30" controlledItems={false}>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <HighlightItem key={card.id}>
              <Card
                card={card}
                onRemove={(target) => {
                  setRemoving(target);
                  setRmOpen(true);
                }}
              />
            </HighlightItem>
          ))}
        </div>
      </Highlight>

      <Surface size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-m">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 id="h-m" className="text-[15px] font-semibold">
            Target × Workspace
          </h2>
          <p className="text-xs text-muted-foreground">
            Toggle writes <span className="mono">acc.config.yaml</span>. Sync applies it.
          </p>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              {matrix.columns.map((column) => (
                <TableHead key={column.id} className="text-center">
                  {column.name}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className="text-center">
            {matrix.rows.length === 0 ? (
              <TableRow>
                <TableCell className="text-left text-muted-foreground" colSpan={matrix.columns.length + 1}>
                  No repositories yet. Run acc sync in a repo.
                </TableCell>
              </TableRow>
            ) : null}
            {matrix.rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell className="mono text-left">
                  <R>{row.id}</R>
                </TableCell>
                {row.cells.map((cell, index) => (
                  <TableCell key={matrix.columns[index]?.id}>
                    {cell.kind === 'ok' ? (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        ok
                      </StatusBadge>
                    ) : cell.kind === 'drift' ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        {cell.n}
                      </StatusBadge>
                    ) : cell.kind === 'skipped' ? (
                      <StatusBadge kind="disabled" title={`${cell.n} files already tracked in git`}>
                        <Icon n="minus" />
                        {cell.n} skipped
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="disabled">
                        <Icon n="minus" />
                        off
                      </StatusBadge>
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Surface>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="gap-0 p-0 sm:max-w-md">
          <DialogHeader className="border-b p-4">
            <DialogTitle className="text-[15px] font-semibold">Add adapter</DialogTitle>
            <DialogDescription className="text-xs">
              Equivalent to <span className="mono">acc target add</span>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 p-4">
            <RadioGroup value={String(source)} onValueChange={(v) => setSource(Number(v))} className="grid grid-cols-3 gap-2" aria-label="Source">
              {SOURCES.map(([title, sub], index) => (
                <Label
                  key={title}
                  className={`cursor-pointer rounded-md border p-2.5 text-[13px] ${source === index ? 'border-primary bg-primary/10' : ''}`.trim()}
                >
                  <RadioGroupItem value={String(index)} className="sr-only" />
                  <b>{title}</b>
                  <span className="block text-xs text-muted-foreground">{sub}</span>
                </Label>
              ))}
            </RadioGroup>
            <Label className="block text-xs font-medium">
              Adapter id
              <Input className="mono mt-1" defaultValue="copilot" />
            </Label>
            <Label className="block text-xs font-medium">
              Use
              <Input className="mono mt-1" defaultValue="./adapters/copilot.ts" />
            </Label>
            <div className="flex items-start gap-2 rounded-md border border-drift/30 bg-drift/10 p-2.5 text-xs">
              <Icon n="alert" className="mt-0.5 text-drift" />
              <p>Custom adapters run code with your user permissions. Only add adapters from this repo or a pinned package.</p>
            </div>
            <Label className="flex items-center gap-2 text-[13px]">
              <Checkbox /> Scaffold skeleton and snapshot test (<span className="mono">--scaffold</span>)
            </Label>
            <Label className="flex items-center gap-2 text-[13px]">
              <Checkbox /> I understand this runs code (<span className="mono">--yes</span>)
            </Label>
          </div>
          <DialogFooter className="flex-row items-center gap-2 border-t p-3">
            <span className="mono text-xs text-muted-foreground">acc target add copilot --scaffold</span>
            <span className="ml-auto" />
            <Button type="button" variant="secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="default" onClick={() => setAddOpen(false)}>
              Add adapter
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rmOpen} onOpenChange={setRmOpen}>
        <DialogContent className="gap-0 p-0 sm:max-w-md">
          <DialogHeader className="p-4">
            <DialogTitle className="text-[15px] font-semibold">Remove {removing?.name ?? ''}?</DialogTitle>
            <DialogDescription className="mt-2 text-[13px]">
              Removes the target from <span className="mono">acc.config.yaml</span>. With <span className="mono">--clean</span> ACC also deletes the{' '}
              {removing?.files ?? 0} files it generated in {removing?.workspaces ?? 0} workspace
              {removing?.workspaces === 1 ? '' : 's'} and removes their <span className="mono">.git/info/exclude</span> lines. Tracked files are never deleted.
            </DialogDescription>
          </DialogHeader>
          <div className="px-4 pb-2">
            <Label className="flex items-center gap-2 text-[13px]">
              <Checkbox defaultChecked /> Clean generated files (<span className="mono">--clean</span>)
            </Label>
          </div>
          <DialogFooter className="flex-row items-center gap-2 border-t p-3">
            <span className="mono text-xs text-muted-foreground">acc target remove {removing?.id ?? ''} --clean</span>
            <span className="ml-auto" />
            <Button type="button" variant="secondary" onClick={() => setRmOpen(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={() => setRmOpen(false)}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
