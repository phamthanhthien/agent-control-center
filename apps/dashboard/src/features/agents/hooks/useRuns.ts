import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunCommandView, RunView } from '@acc/server-client/browser';
import { consoleApi, consoleData } from '@/services/api/console';
import { appendPage, type OutputState } from '../lib/runs-view';

/* The commands and runs of a session, read over /api/v1/acp/sessions/<id>/runs. The commands are read when the session is picked
 * (they come from package.json), the run list is polled lightly: every second while a command runs, every few seconds otherwise,
 * and not at all while the tab is hidden. */

export const FAST_MS = 1000;
export const SLOW_MS = 4000;
export const OUTPUT_MS = 700;

export interface RunsState {
  commands: RunCommandView[] | null;
  warnings: string[];
  runs: RunView[];
  error: string | null;
  /** Read the run list at once, after an action. */
  refresh: () => void;
}

export function useRuns(sessionId: string | null): RunsState {
  const [commands, setCommands] = useState<{ id: string; items: RunCommandView[]; warnings: string[] } | null>(null);
  const [list, setList] = useState<{ id: string; runs: RunView[] } | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [nonce, setNonce] = useState(0);
  const running = useRef(false);

  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    consoleData(consoleApi().runs(sessionId, { commands: true }))
      .then((body) => {
        if (!live) return;
        setCommands({ id: sessionId, items: body.commands ?? [], warnings: body.warnings ?? [] });
        setList({ id: sessionId, runs: body.runs });
        setError(null);
      })
      .catch((e: unknown) => {
        if (live) setError({ id: sessionId, message: e instanceof Error ? e.message : 'Failed' });
      });
    return () => {
      live = false;
    };
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      if (stopped) return;
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(tick, SLOW_MS);
        return;
      }
      consoleData(consoleApi().runs(sessionId))
        .then((body) => {
          if (stopped) return;
          running.current = body.runs.some((run) => run.status === 'running');
          setList((old) => (old && old.id === sessionId && JSON.stringify(old.runs) === JSON.stringify(body.runs) ? old : { id: sessionId, runs: body.runs }));
        })
        .catch(() => undefined)
        .finally(() => {
          if (!stopped) timer = setTimeout(tick, running.current ? FAST_MS : SLOW_MS);
        });
    };
    timer = setTimeout(tick, nonce === 0 ? FAST_MS : 0);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [sessionId, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  const mine = <T extends { id: string }>(value: T | null): T | null => (value && value.id === sessionId ? value : null);
  return {
    commands: mine(commands)?.items ?? null,
    warnings: mine(commands)?.warnings ?? [],
    runs: mine(list)?.runs ?? [],
    error: mine(error)?.message ?? null,
    refresh,
  };
}

const EMPTY: OutputState = { lines: [], next: 0, partial: '' };

/** The output of one run. It polls while the run goes, and once more after it ended to get the last lines. */
export function useRunOutput(sessionId: string | null, runId: string | null, running: boolean): OutputState {
  const [state, setState] = useState<{ key: string; output: OutputState }>({ key: '', output: EMPTY });
  const key = sessionId && runId ? `${sessionId}:${runId}` : '';
  const cursor = useRef({ key: '', next: 0 });

  useEffect(() => {
    if (!key || !sessionId || !runId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (cursor.current.key !== key) cursor.current = { key, next: 0 };
    const read = (again: boolean) => {
      consoleData(consoleApi().runs(sessionId, { run: runId, after: cursor.current.next }))
        .then((body) => {
          if (stopped || !body.output) return;
          const page = body.output;
          cursor.current = { key, next: page.next };
          setState((old) => ({ key, output: appendPage(old.key === key ? old.output : EMPTY, page) }));
        })
        .catch(() => undefined)
        .finally(() => {
          if (!stopped && again) timer = setTimeout(() => read(true), OUTPUT_MS);
        });
    };
    read(running);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [key, sessionId, runId, running]);

  return state.key === key ? state.output : EMPTY;
}
