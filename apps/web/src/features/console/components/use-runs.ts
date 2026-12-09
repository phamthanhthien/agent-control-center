'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { appendPage, type CommandItem, type OutputPageItem, type OutputState, type RunItem } from '@/features/console/lib/runs-view';

/* The commands and runs of a session, read over /api/sessions/<id>/runs. The commands are read when the session is picked (they
 * come from package.json), the run list is polled lightly: every second while a command runs, every few seconds otherwise, and not at
 * all while the tab is hidden. */

const FAST_MS = 1000;
const SLOW_MS = 4000;
const OUTPUT_MS = 700;

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', signal });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
  return body;
}

export interface RunsState {
  commands: CommandItem[] | null;
  warnings: string[];
  runs: RunItem[];
  error: string | null;
  /** Read the run list at once, after an action. */
  refresh: () => void;
}

export function useRuns(sessionId: string | null): RunsState {
  const [commands, setCommands] = useState<{ id: string; items: CommandItem[]; warnings: string[] } | null>(null);
  const [list, setList] = useState<{ id: string; runs: RunItem[] } | null>(null);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [nonce, setNonce] = useState(0);
  const running = useRef(false);

  useEffect(() => {
    if (!sessionId) return;
    const control = new AbortController();
    getJson<{ commands: CommandItem[]; warnings: string[]; runs: RunItem[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/runs?commands=1`, control.signal)
      .then((body) => {
        setCommands({ id: sessionId, items: body.commands, warnings: body.warnings });
        setList({ id: sessionId, runs: body.runs });
        setError(null);
      })
      .catch((e: unknown) => {
        if (!control.signal.aborted) setError({ id: sessionId, message: e instanceof Error ? e.message : 'Failed' });
      });
    return () => control.abort();
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let control = new AbortController();
    const tick = () => {
      if (stopped) return;
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(tick, SLOW_MS);
        return;
      }
      control = new AbortController();
      getJson<{ runs: RunItem[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/runs`, control.signal)
        .then((body) => {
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
      control.abort();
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

/** The output of one run. It polls while the run goes, and once more after it ended to get the last lines. */
export function useRunOutput(sessionId: string | null, runId: string | null, running: boolean): OutputState {
  const [state, setState] = useState<{ key: string; output: OutputState }>({ key: '', output: { lines: [], next: 0, partial: '' } });
  const key = sessionId && runId ? `${sessionId}:${runId}` : '';
  const cursor = useRef({ key: '', next: 0 });

  useEffect(() => {
    if (!key || !sessionId || !runId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const control = new AbortController();
    if (cursor.current.key !== key) cursor.current = { key, next: 0 };
    const read = (again: boolean) => {
      getJson<{ output?: OutputPageItem }>(
        `/api/sessions/${encodeURIComponent(sessionId)}/runs?run=${encodeURIComponent(runId)}&after=${cursor.current.next}`,
        control.signal
      )
        .then((body) => {
          if (stopped || !body.output) return;
          const page = body.output;
          cursor.current = { key, next: page.next };
          setState((old) => ({ key, output: appendPage(old.key === key ? old.output : { lines: [], next: 0, partial: '' }, page) }));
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
      control.abort();
    };
  }, [key, sessionId, runId, running]);

  return state.key === key ? state.output : { lines: [], next: 0, partial: '' };
}
