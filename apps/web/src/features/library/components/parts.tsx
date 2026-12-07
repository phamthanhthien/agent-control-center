'use client';

import { Badge, badgeVariants } from '@acc/ui/components/badge';
import { cn } from '@acc/ui/lib/utils';
import { Icon, type IconName } from '@/components/common/icon';
import { Tip } from '@/components/common/tip';
import type { TargetKey } from '@/features/library/server/registry';

export const MODE_ICON: Record<string, IconName> = { always: 'infinity', glob: 'asterisk', auto: 'sparkles', manual: 'hand' };

/** Adapter avatar colours from the mockups (C / K / A / CC / Cx). Class names are literal so Tailwind keeps them. */
export const TARGET_META: Record<TargetKey, { label: string; letter: string; avatar: string; dot: string; small: string }> = {
  cursor: {
    label: 'Cursor',
    letter: 'C',
    avatar: 'bg-chart-1/20 text-foreground dark:text-chart-1',
    dot: 'bg-chart-1',
    small: 'bg-chart-1/20 text-foreground dark:text-chart-1',
  },
  kiro: {
    label: 'Kiro',
    letter: 'K',
    avatar: 'bg-chart-2/20 text-foreground dark:text-chart-2',
    dot: 'bg-chart-2',
    small: 'bg-chart-2/20 text-foreground dark:text-chart-2',
  },
  'agents-md': {
    label: 'AGENTS.md',
    letter: 'A',
    avatar: 'bg-chart-3/20 text-foreground dark:text-chart-3',
    dot: 'bg-chart-3',
    small: 'bg-chart-3/20 text-foreground dark:text-chart-3',
  },
  'claude-code': {
    label: 'Claude Code',
    letter: 'CC',
    avatar: 'bg-chart-5/20 text-foreground dark:text-chart-5',
    dot: 'bg-chart-5',
    small: 'bg-chart-5/20 text-foreground dark:text-chart-5',
  },
  codex: {
    label: 'Codex',
    letter: 'Cx',
    avatar: 'bg-chart-4/20 text-foreground dark:text-chart-4',
    dot: 'bg-chart-4',
    small: 'bg-chart-4/20 text-foreground dark:text-chart-4',
  },
};

export function Avatar({ id }: { id: TargetKey }) {
  const m = TARGET_META[id];
  return <span className={`grid size-5 place-items-center rounded-md ${m.avatar} text-[11px] font-semibold`}>{m.letter}</span>;
}

/** Mode icon and glossary tooltip (`data-tip="mode_glob"`). */
export function ModeTag({ mode }: { mode: string }) {
  return (
    <Tip k={`mode_${mode}`} className={cn(badgeVariants({ variant: 'tag', size: 'sm' }))}>
      <Icon n={MODE_ICON[mode] ?? 'asterisk'} className="size-3" />
      {mode}
    </Tip>
  );
}

/** Mode pill used in list rows. */
export function ModePill({ mode }: { mode: string }) {
  return (
    <Badge variant="mode" size="sm">
      <Icon n={MODE_ICON[mode] ?? 'asterisk'} className="size-3" />
      {mode}
    </Badge>
  );
}

/** Rendered markdown (lib/markdown.ts output) with the mockup's article styles. */
export function Markdown({ html, className = '' }: { html: string; className?: string }) {
  return (
    <div
      className={`[&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_code]:text-[12.5px] [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_li]:my-1 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
