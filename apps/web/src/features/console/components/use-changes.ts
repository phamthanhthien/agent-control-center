'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangesData } from '@/features/console/server/changes';

/** Wait this long after a file-edit event before reading git again, so a burst of edits costs one read. */
export const REFRESH_DEBOUNCE_MS = 500;

export interface ChangesState {
  data: ChangesData | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', signal });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
  return body;
}

/**
 * The changed files of a session. It reads once when the session is picked, and again (debounced) whenever `signal` changes:
 * the Agents page passes a value built from the session state that its live stream pushes, which moves when an edit lands or a
 * turn ends. The list that is on screen stays while the next read runs.
 */
export function useChanges(sessionId: string | null, signal: string): ChangesState {
  const [result, setResult] = useState<{ id: string; data: ChangesData | null; error: string | null } | null>(null);
  const [nonce, setNonce] = useState(0);
  const loadedFor = useRef<string | null>(null);
  const immediate = useRef(false);

  useEffect(() => {
    if (!sessionId) return;
    const control = new AbortController();
    // The first read of a session and a manual refresh go at once; the ones a stream update causes wait for the debounce.
    const wait = loadedFor.current === sessionId && !immediate.current ? REFRESH_DEBOUNCE_MS : 0;
    immediate.current = false;
    const timer = setTimeout(() => {
      getJson<ChangesData>(`/api/sessions/${encodeURIComponent(sessionId)}/changes`, control.signal)
        .then((data) => {
          loadedFor.current = sessionId;
          setResult({ id: sessionId, data, error: null });
        })
        .catch((error: unknown) => {
          if (control.signal.aborted) return;
          setResult((old) => ({ id: sessionId, data: old?.id === sessionId ? old.data : null, error: error instanceof Error ? error.message : 'Failed' }));
        });
    }, wait);
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [sessionId, signal, nonce]);

  const refresh = useCallback(() => {
    immediate.current = true;
    setNonce((n) => n + 1);
  }, []);

  const mine = result && result.id === sessionId ? result : null;
  return { data: mine?.data ?? null, error: mine?.error ?? null, loading: Boolean(sessionId) && !mine, refresh };
}

export interface FileDiffState {
  diff: { kind: 'diff'; text: string } | { kind: 'binary' } | { kind: 'sensitive' } | { kind: 'large'; lines: number } | null;
  error: string | null;
  loading: boolean;
}

/** The diff of one file. `version` changes when the list says the file changed, which reads it again. */
export function useFileDiff(sessionId: string | null, file: string | null, version: string, force: boolean): FileDiffState {
  const [result, setResult] = useState<{ key: string; diff: FileDiffState['diff']; error: string | null } | null>(null);
  const key = sessionId && file ? `${sessionId}\u0000${file}\u0000${force ? 1 : 0}` : '';
  useEffect(() => {
    if (!key || !sessionId || !file) return;
    const control = new AbortController();
    getJson<NonNullable<FileDiffState['diff']>>(
      `/api/sessions/${encodeURIComponent(sessionId)}/changes/diff?path=${encodeURIComponent(file)}${force ? '&force=1' : ''}`,
      control.signal
    )
      .then((diff) => setResult({ key, diff, error: null }))
      .catch((error: unknown) => {
        if (!control.signal.aborted) setResult({ key, diff: null, error: error instanceof Error ? error.message : 'Failed' });
      });
    return () => control.abort();
  }, [key, sessionId, file, force, version]);
  const mine = result && result.key === key ? result : null;
  return { diff: mine?.diff ?? null, error: mine?.error ?? null, loading: Boolean(key) && !mine };
}

export interface HistoryItem {
  sha: string;
  short: string;
  author: string;
  at: string;
  subject: string;
}

/** Commits since the base, read only while the History tab is open. */
export function useHistory(sessionId: string | null, active: boolean, signal: string): { commits: HistoryItem[] | null; error: string | null } {
  const [result, setResult] = useState<{ id: string; commits: HistoryItem[] | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!sessionId || !active) return;
    const control = new AbortController();
    getJson<{ commits: HistoryItem[] }>(`/api/sessions/${encodeURIComponent(sessionId)}/changes/history`, control.signal)
      .then((body) => setResult({ id: sessionId, commits: body.commits, error: null }))
      .catch((error: unknown) => {
        if (!control.signal.aborted) setResult({ id: sessionId, commits: null, error: error instanceof Error ? error.message : 'Failed' });
      });
    return () => control.abort();
  }, [sessionId, active, signal]);
  const mine = result && result.id === sessionId ? result : null;
  return { commits: mine?.commits ?? null, error: mine?.error ?? null };
}
