import type { AcpApprovals, AcpRowsMessage, AcpSessionState, StreamRow } from '@acc/server-client/browser';

/*
 * One ACP subscription per tab: a single EventSource on /api/v1/acp/stream however many components listen (the sidebar badge,
 * the Agents page). The session list of the stream is the union of what the listeners want; a change reconnects once. While
 * the stream is down, a slow poll of approvals and states runs (the browser retries the stream by itself, `retry: 2000`).
 * Rows are kept per session, the latest version of each seq, and handed out sorted.
 */

export interface EventSourceLike {
  onopen: ((this: EventSourceLike, ev: Event) => unknown) | null;
  onerror: ((this: EventSourceLike, ev: Event) => unknown) | null;
  addEventListener(type: string, listener: (ev: MessageEvent<string>) => void): void;
  close(): void;
}

export type LiveStatus = 'connecting' | 'live' | 'down';

export interface AcpListener {
  /** The session whose state and rows this listener wants; null for the approvals only. */
  session: string | null;
  approvals?: (data: AcpApprovals) => void;
  state?: (data: AcpSessionState) => void;
  rows?: (rows: StreamRow[]) => void;
  status?: (status: LiveStatus) => void;
}

export interface AcpLiveDeps {
  open: (url: string) => EventSourceLike | null;
  /** One fallback read while the stream is down. */
  poll: (sessions: string[]) => Promise<{ approvals: AcpApprovals | null; states: AcpSessionState[] }>;
  pollMs?: number;
  /** Runs `fn` soon, once per burst of subscribe and unsubscribe calls. */
  defer?: (fn: () => void) => void;
}

export const FALLBACK_POLL_MS = 30_000;

export function createAcpLive(deps: AcpLiveDeps) {
  const listeners = new Set<AcpListener>();
  const rows = new Map<string, Map<number, StreamRow>>();
  let approvals: AcpApprovals | null = null;
  const states = new Map<string, AcpSessionState>();
  let source: EventSourceLike | null = null;
  let connectedFor: string | null = null;
  let status: LiveStatus = 'connecting';
  let fallback: ReturnType<typeof setInterval> | null = null;
  let scheduled = false;
  const defer = deps.defer ?? ((fn: () => void) => void setTimeout(fn, 0));

  const wanted = () => [...new Set([...listeners].flatMap((l) => (l.session ? [l.session] : [])))].sort();

  const sortedRows = (id: string): StreamRow[] => [...(rows.get(id)?.values() ?? [])].sort((a, b) => a.seq - b.seq);

  function setStatus(next: LiveStatus) {
    if (status === next) return;
    status = next;
    for (const l of listeners) l.status?.(next);
  }

  function emitApprovals(data: AcpApprovals) {
    approvals = data;
    for (const l of listeners) l.approvals?.(data);
  }

  function emitState(data: AcpSessionState) {
    states.set(data.id, data);
    for (const l of listeners) if (l.session === data.id) l.state?.(data);
  }

  function emitRows(message: AcpRowsMessage) {
    if (!wanted().includes(message.session)) return;
    const known = rows.get(message.session) ?? new Map<number, StreamRow>();
    for (const row of message.rows) known.set(row.seq, row);
    rows.set(message.session, known);
    const sorted = sortedRows(message.session);
    for (const l of listeners) if (l.session === message.session) l.rows?.(sorted);
  }

  async function pollOnce() {
    try {
      const result = await deps.poll(wanted());
      if (result.approvals) emitApprovals(result.approvals);
      for (const state of result.states) emitState(state);
    } catch {
      // The server may be restarting; the next poll tries again.
    }
  }

  function startFallback() {
    setStatus('down');
    if (fallback) return;
    void pollOnce();
    fallback = setInterval(() => void pollOnce(), deps.pollMs ?? FALLBACK_POLL_MS);
  }

  function stopFallback() {
    if (fallback) clearInterval(fallback);
    fallback = null;
  }

  function close() {
    source?.close();
    source = null;
    connectedFor = null;
    stopFallback();
  }

  function connect() {
    scheduled = false;
    if (listeners.size === 0) {
      close();
      approvals = null;
      states.clear();
      rows.clear();
      status = 'connecting';
      return;
    }
    const ids = wanted();
    // Rows of sessions nobody shows any more are dropped; a later listener gets them again from the stream.
    for (const id of [...rows.keys()]) if (!ids.includes(id)) rows.delete(id);
    const key = ids.join(',');
    if (source && connectedFor === key) return;
    source?.close();
    connectedFor = key;
    const es = deps.open(`/api/v1/acp/stream${key ? `?session=${encodeURIComponent(key)}` : ''}`);
    source = es;
    if (!es) return startFallback();
    setStatus('connecting');
    es.onopen = () => {
      stopFallback();
      setStatus('live');
    };
    es.onerror = () => startFallback();
    es.addEventListener('approvals', (ev) => emitApprovals(JSON.parse(ev.data) as AcpApprovals));
    es.addEventListener('state', (ev) => emitState(JSON.parse(ev.data) as AcpSessionState));
    es.addEventListener('rows', (ev) => emitRows(JSON.parse(ev.data) as AcpRowsMessage));
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    defer(connect);
  }

  return {
    /** Subscribe; the listener gets what is known at once. Returns the unsubscribe function. */
    subscribe(listener: AcpListener): () => void {
      listeners.add(listener);
      if (approvals) listener.approvals?.(approvals);
      if (listener.session) {
        const state = states.get(listener.session);
        if (state) listener.state?.(state);
        if (rows.has(listener.session)) listener.rows?.(sortedRows(listener.session));
      }
      listener.status?.(status);
      schedule();
      return () => {
        listeners.delete(listener);
        schedule();
      };
    },
    status: () => status,
    /** For tests: the URL the stream is open on, or null. */
    connectedFor: () => connectedFor,
  };
}

export type AcpLive = ReturnType<typeof createAcpLive>;
