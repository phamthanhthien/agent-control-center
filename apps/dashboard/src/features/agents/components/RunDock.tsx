import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { durationOf, formatDuration, runBadge, tabsOf, type RunItem } from '../lib/runs-view';
import { useRunActionMutation } from '@/services/mutations/console/useRunMutations';
import { useV } from '@/hooks/useT';
import { useLocalSetting } from '@/hooks/useLocalSetting';
import { useRunOutput, type RunsState } from '../hooks/useRuns';

const FAILED = new Set(['failed', 'timeout']);

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function Output({ sessionId, run }: { sessionId: string; run: RunItem }) {
  const v = useV();
  const output = useRunOutput(sessionId, run.id, run.status === 'running');
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const text = output.partial ? [...output.lines, output.partial] : output.lines;
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [output]);
  useEffect(() => {
    pinned.current = true;
  }, [run.id]);
  return (
    <div
      ref={box}
      role="log"
      tabIndex={0}
      aria-label={v('run_output_aria', { label: run.commandId })}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="mono min-h-0 flex-1 overflow-auto bg-muted/40 px-3 py-2 text-[11.5px] leading-[1.45] whitespace-pre"
      data-run-output
    >
      {text.length === 0 ? <span className="text-muted-foreground">{v('run_no_output')}</span> : <R>{text.join('\n')}</R>}
    </div>
  );
}

function RunPanel({
  sessionId,
  run,
  onChanged,
  onFill,
  onClose,
}: {
  sessionId: string;
  run: RunItem;
  onChanged: (runId?: string) => void;
  onFill: (text: string) => void;
  onClose: () => void;
}) {
  const v = useV();
  const badge = runBadge(run);
  const running = run.status === 'running';
  const now = useNow(running);
  const [note, setNote] = useState('');
  const mutation = useRunActionMutation();
  const pending = mutation.isPending;
  const act = (action: 'stop' | 'restart') => {
    setNote('');
    mutation.mutate(
      { sessionId, runId: run.id, action },
      {
        onSuccess: (result) => {
          if (!result.ok) setNote(result.message);
          onChanged('runId' in result ? result.runId : undefined);
        },
      }
    );
  };
  const send = () => {
    setNote('');
    mutation.mutate(
      { sessionId, runId: run.id, action: 'failure' },
      {
        onSuccess: (result) => {
          if (result.ok && 'text' in result && result.text) {
            onFill(result.text);
            setNote(v('run_filled'));
          } else setNote(result.message);
        },
      }
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-run-panel={run.commandId} data-run-status={run.status}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5">
        <StatusBadge kind={badge.kind}>{v(badge.key)}</StatusBadge>
        {run.exitCode !== null && run.status !== 'passed' ? (
          <span className="mono text-xs text-muted-foreground">{v('run_exit', { code: run.exitCode })}</span>
        ) : null}
        <span className="mono text-xs text-muted-foreground" aria-label="duration">
          {formatDuration(durationOf(run, now))}
        </span>
        <span className="mono min-w-0 flex-1 truncate text-xs text-muted-foreground" title={run.cmd}>
          <R>{run.cmd}</R>
        </span>
        {run.requestedBy === 'agent' ? <span className="text-xs text-muted-foreground">{v('run_by_agent')}</span> : null}
        {run.port ? <span className="mono text-xs text-muted-foreground">{v('run_port', { port: run.port })}</span> : null}
        {run.url && running ? (
          <a
            className="mono truncate text-xs text-primary hover:underline"
            href={run.url}
            target="_blank"
            rel="noopener noreferrer"
            title={v('run_open_url', { url: run.url })}
            data-run-url
          >
            {run.url}
          </a>
        ) : null}
        <span className="ml-auto flex items-center gap-1">
          {running ? (
            <Button size="compact" variant="outline" disabled={pending} onClick={() => act('stop')} data-run-stop>
              <Icon n="stop" />
              {v('run_stop')}
            </Button>
          ) : null}
          <Button size="compact" variant="outline" disabled={pending} onClick={() => act('restart')} data-run-restart>
            <Icon n="refresh" />
            {v('run_restart')}
          </Button>
          {FAILED.has(run.status) ? (
            <Button size="compact" disabled={pending} title={v('run_send_hint')} onClick={send} data-run-send>
              <Icon n="arrow" />
              {v('run_send')}
            </Button>
          ) : null}
          {!running ? (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={v('run_close_tab', { label: run.commandId })}
              title={v('run_close_tab', { label: run.commandId })}
              onClick={onClose}
            >
              <Icon n="x" />
            </Button>
          ) : null}
        </span>
      </div>
      {note ? (
        <p className="shrink-0 border-b px-3 py-1 text-xs text-muted-foreground" role="status" data-run-note>
          <R>{note}</R>
        </p>
      ) : null}
      <Output sessionId={sessionId} run={run} />
    </div>
  );
}

/**
 * The bottom dock of the session: one tab per command that ran, with its newest run. Output streams while the command runs;
 * a failed command can be sent to the agent (the text goes to the message box first, or straight to the agent when "Auto-send
 * failures" is on and the agent is free).
 */
export function RunDock({
  sessionId,
  runs,
  focus,
  open,
  onOpenChange,
  onFill,
  canSend,
  sendNow,
}: {
  sessionId: string;
  runs: RunsState;
  /** The dock is expanded. Kept by the page, so a click on a Run button can open it. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Command id to show: changes when a run is started or its button is clicked. */
  focus: { commandId: string; n: number } | null;
  onFill: (text: string) => void;
  /** True when the agent can take a message right now. */
  canSend: boolean;
  sendNow: (text: string) => Promise<boolean>;
}) {
  const v = useV();
  const [auto, setAuto] = useLocalSetting(`acc.runs.autosend.${sessionId}`, '0');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<string | null>(null);
  const [autoNote, setAutoNote] = useState('');
  const tabs = useMemo(() => tabsOf(runs.runs, closed), [runs.runs, closed]);
  const active = tabs.find((run) => run.commandId === picked) ?? tabs[0] ?? null;

  // A new focus (a Run button was clicked) picks that command's tab. Adjusting state during render avoids a second paint.
  const [seenFocus, setSeenFocus] = useState(0);
  if (focus && focus.n !== seenFocus) {
    setSeenFocus(focus.n);
    setPicked(focus.commandId);
    setClosed(new Set());
  }

  // Auto-send: only for a command this page saw running and then fail, and only one the person started.
  const seen = useRef(new Map<string, string>());
  const autoOn = auto === '1';
  const failure = useRunActionMutation();
  const failureRef = useRef(failure.mutateAsync);
  const latest = useRef({ canSend, sendNow, onFill });
  useEffect(() => {
    latest.current = { canSend, sendNow, onFill };
    failureRef.current = failure.mutateAsync;
  });
  useEffect(() => {
    for (const run of runs.runs) {
      const before = seen.current.get(run.id);
      seen.current.set(run.id, run.status);
      if (!autoOn || before !== 'running' || !FAILED.has(run.status) || run.requestedBy !== 'user') continue;
      void failureRef.current({ sessionId, runId: run.id, action: 'failure' }).then(async (block) => {
        if (!block.ok || !('text' in block) || !block.text) return;
        if (latest.current.canSend && (await latest.current.sendNow(block.text))) setAutoNote(v('run_autosent', { label: run.commandId }));
        else latest.current.onFill(block.text);
      });
    }
  }, [runs.runs, autoOn, sessionId, v]);

  const changed = useCallback(
    (runId?: string) => {
      runs.refresh();
      if (runId) setClosed((old) => new Set([...old].filter((id) => id !== runId)));
    },
    [runs]
  );

  if (tabs.length === 0) return null;
  const expanded = open;
  return (
    <section className="shrink-0 border-t bg-card" aria-label={v('run_dock_aria')} data-run-dock data-open={expanded}>
      <div className="flex items-center gap-2 px-3 py-1">
        <Button
          size="compact"
          variant="ghost"
          aria-expanded={expanded}
          title={v(expanded ? 'run_dock_hide' : 'run_dock_show')}
          onClick={() => onOpenChange(!expanded)}
          data-run-toggle
        >
          <Icon n={expanded ? 'chevd' : 'chev'} />
          <span className="font-semibold">{v('run_title')}</span>
        </Button>
        {expanded ? (
          <Tabs value={active?.commandId ?? ''} onValueChange={(next) => setPicked(String(next))} className="min-w-0 flex-1 gap-0">
            <TabsList className="max-w-full overflow-x-auto" aria-label={v('run_tabs_aria')}>
              {tabs.map((run) => (
                <TabsTrigger key={run.commandId} value={run.commandId} className="gap-1.5 px-2.5 text-xs" data-run-tab={run.commandId}>
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${run.status === 'running' ? 'animate-pulse bg-primary' : run.status === 'passed' ? 'bg-synced' : run.status === 'stopped' ? 'bg-muted-foreground' : 'bg-destructive'}`}
                  />
                  {run.commandId}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {tabs.map((run) => `${run.commandId}: ${v(runBadge(run).key)}`).join(' · ')}
          </span>
        )}
        <label className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title={v('run_autosend_hint')}>
          <StatusSwitch size="sm" checked={autoOn} onCheckedChange={(next) => setAuto(next ? '1' : '0')} aria-label={v('run_autosend')} data-run-autosend />
          {v('run_autosend')}
        </label>
      </div>
      {autoNote && expanded ? (
        <p className="border-t px-3 py-1 text-xs text-muted-foreground" role="status">
          {autoNote}
        </p>
      ) : null}
      {expanded && active ? (
        <div className="flex h-56 min-h-0 flex-col border-t">
          <RunPanel
            key={active.commandId}
            sessionId={sessionId}
            run={active}
            onChanged={changed}
            onFill={onFill}
            onClose={() => setClosed((old) => new Set(old).add(active.id))}
          />
        </div>
      ) : null}
    </section>
  );
}
