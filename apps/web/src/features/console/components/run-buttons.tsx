'use client';

import { useState, useTransition } from 'react';
import { Button } from '@acc/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@acc/ui/components/dropdown-menu';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { mainCommands, type CommandItem, type RunItem } from '@/features/console/lib/runs-view';
import { startRun } from '@/features/console/server/runs-actions';
import { useV } from '@/lib/i18n/use-i18n';
import type { RunsState } from './use-runs';

/**
 * The Run button group of the session header: one button per well-known command (dev, test, lint, typecheck, build) and a menu
 * for the rest. A command that is running shows as pressed, and a click opens its tab instead of starting it a second time.
 */
export function RunButtons({ sessionId, runs, onOpen }: { sessionId: string; runs: RunsState; onOpen: (commandId: string) => void }) {
  const v = useV();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();
  const { commands } = runs;
  if (!commands) return null;
  if (commands.length === 0)
    return (
      <span className="text-xs text-muted-foreground" data-run-none>
        {v('run_none')}
      </span>
    );
  const split = mainCommands(commands);
  const live = (id: string): RunItem | undefined => runs.runs.find((run) => run.commandId === id && run.status === 'running');

  const go = (command: CommandItem) => {
    if (live(command.id)) {
      onOpen(command.id);
      return;
    }
    setNote('');
    start(async () => {
      const result = await startRun({ sessionId, commandId: command.id });
      if (!result.ok) setNote(result.message);
      else onOpen(command.id);
      runs.refresh();
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label={v('run_group_aria')} data-run-buttons>
      {split.main.map((command) => {
        const running = Boolean(live(command.id));
        return (
          <Button
            key={command.id}
            size="compact"
            variant={running ? 'secondary' : 'outline'}
            aria-pressed={running}
            disabled={pending && !running}
            title={running ? v('run_running_hint', { label: command.label }) : v('run_start_hint', { cmd: command.cmd })}
            onClick={() => go(command)}
            data-run-command={command.id}
          >
            <Icon n={running ? 'loader' : 'play'} className={running ? 'animate-spin' : ''} />
            {command.label.replace(/ \(.*\)$/, '')}
          </Button>
        );
      })}
      {split.more.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="compact" variant="outline" aria-label={v('run_more_aria')} data-run-more />}>
            {split.main.length === 0 ? <Icon n="play" /> : null}
            {split.main.length === 0 ? v('run_title') : v('run_more')}
            <Icon n="chevd" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {split.more.map((command) => (
              <DropdownMenuItem key={command.id} onClick={() => go(command)} title={command.cmd} data-run-command={command.id}>
                <Icon n={live(command.id) ? 'loader' : 'play'} className={live(command.id) ? 'animate-spin' : ''} />
                <span className="mono text-xs">{command.id}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {runs.warnings.map((why) => (
        <span key={why} className="basis-full text-right text-xs text-muted-foreground" role="note" data-run-warning>
          <R>{v('run_warning', { why })}</R>
        </span>
      ))}
      {note ? (
        <span className="basis-full text-xs text-destructive" role="alert">
          <R>{note}</R>
        </span>
      ) : null}
    </div>
  );
}
