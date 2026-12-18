import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangesData, FileDiffData, HistoryCommitData } from '@acc/server-client/browser';
import { consoleApi, consoleData } from '@/services/api/console';

/** Wait this long after a file-edit event before reading git again, so a burst of edits costs one read. */
export const REFRESH_DEBOUNCE_MS = 500;

export interface ChangesState {
  data: ChangesData | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : 'Failed');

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
    let live = true;
    // The first read of a session and a manual refresh go at once; the ones a stream update causes wait for the debounce.
    const wait = loadedFor.current === sessionId && !immediate.current ? REFRESH_DEBOUNCE_MS : 0;
    immediate.current = false;
    const timer = setTimeout(() => {
      consoleData(consoleApi().changes(sessionId))
        .then((data) => {
          if (!live) return;
          loadedFor.current = sessionId;
          setResult({ id: sessionId, data, error: null });
        })
        .catch((error: unknown) => {
          if (!live) return;
          setResult((old) => ({ id: sessionId, data: old?.id === sessionId ? old.data : null, error: reason(error) }));
        });
    }, wait);
    return () => {
      live = false;
      clearTimeout(timer);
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
  diff: FileDiffData | null;
  error: string | null;
  loading: boolean;
}

/** The diff of one file. `version` changes when the list says the file changed, which reads it again. */
export function useFileDiff(sessionId: string | null, file: string | null, version: string, force: boolean): FileDiffState {
  const [result, setResult] = useState<{ key: string; diff: FileDiffData | null; error: string | null } | null>(null);
  const key = sessionId && file ? `${sessionId}\u0000${file}\u0000${force ? 1 : 0}` : '';
  useEffect(() => {
    if (!key || !sessionId || !file) return;
    let live = true;
    consoleData(consoleApi().diff(sessionId, file, force))
      .then((diff) => live && setResult({ key, diff, error: null }))
      .catch((error: unknown) => live && setResult({ key, diff: null, error: reason(error) }));
    return () => {
      live = false;
    };
  }, [key, sessionId, file, force, version]);
  const mine = result && result.key === key ? result : null;
  return { diff: mine?.diff ?? null, error: mine?.error ?? null, loading: Boolean(key) && !mine };
}

/** Commits since the base, read only while the History tab is open. */
export function useHistory(sessionId: string | null, active: boolean, signal: string): { commits: HistoryCommitData[] | null; error: string | null } {
  const [result, setResult] = useState<{ id: string; commits: HistoryCommitData[] | null; error: string | null } | null>(null);
  useEffect(() => {
    if (!sessionId || !active) return;
    let live = true;
    consoleData(consoleApi().history(sessionId))
      .then((body) => live && setResult({ id: sessionId, commits: body.commits, error: null }))
      .catch((error: unknown) => live && setResult({ id: sessionId, commits: null, error: reason(error) }));
    return () => {
      live = false;
    };
  }, [sessionId, active, signal]);
  const mine = result && result.id === sessionId ? result : null;
  return { commits: mine?.commits ?? null, error: mine?.error ?? null };
}
