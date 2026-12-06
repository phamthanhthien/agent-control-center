'use client';

/* One ACP subscription per tab. The sidebar badge and the Agents page both read from it, so there is a single EventSource on
 * /api/acp/stream however many components listen. While the stream is down, one slow fallback poll of /api/acp runs; it stops
 * as soon as the stream is back. Nothing polls while the stream is open, which is also the idle case. */

export interface AcpApprovals {
  enabled: boolean;
  count: number;
  items: { id: string; sessionId: string; title: string }[];
}

type Listener = {
  /** Session whose state this listener wants; absent for the approvals only. */
  session: string | null;
  approvals?: (data: AcpApprovals) => void;
  state?: (data: unknown) => void;
};

/** Slow poll used only while the stream is down. */
export const FALLBACK_POLL_MS = 30_000;

const listeners = new Set<Listener>();
let lastApprovals: AcpApprovals | null = null;
const lastStates = new Map<string, unknown>();
let source: EventSource | null = null;
let connectedFor = '';
let fallback: ReturnType<typeof setInterval> | null = null;
let reconfigure: ReturnType<typeof setTimeout> | null = null;

function wantedSessions(): string[] {
  return [...new Set([...listeners].flatMap((l) => (l.session ? [l.session] : [])))].sort();
}

function emitApprovals(data: AcpApprovals) {
  lastApprovals = data;
  for (const l of listeners) l.approvals?.(data);
}

function emitState(id: string, data: unknown) {
  lastStates.set(id, data);
  for (const l of listeners) if (l.session === id) l.state?.(data);
}

async function pollOnce(): Promise<void> {
  const ids = wantedSessions();
  try {
    const res = await fetch('/api/acp', { cache: 'no-store' });
    if (res.ok) emitApprovals(((await res.json()) as { approvals: AcpApprovals }).approvals);
    for (const id of ids) {
      const r = await fetch(`/api/acp?session=${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!r.ok) continue;
      const body = (await r.json()) as { state: unknown };
      if (body.state) emitState(id, body.state);
    }
  } catch {
    // The dashboard may be restarting. The next poll tries again.
  }
}

function startFallback() {
  if (fallback) return;
  void pollOnce();
  fallback = setInterval(() => void pollOnce(), FALLBACK_POLL_MS);
}

function stopFallback() {
  if (fallback) clearInterval(fallback);
  fallback = null;
}

function close() {
  source?.close();
  source = null;
  connectedFor = '';
  lastApprovals = null;
  lastStates.clear();
  stopFallback();
}

function connect() {
  const ids = wantedSessions();
  const key = ids.join(',');
  if (listeners.size === 0) {
    close();
    return;
  }
  if (source && connectedFor === key) return;
  source?.close();
  if (typeof EventSource === 'undefined') {
    source = null;
    startFallback();
    return;
  }
  connectedFor = key;
  const es = new EventSource(`/api/acp/stream${key ? `?session=${encodeURIComponent(key)}` : ''}`);
  source = es;
  es.onopen = () => stopFallback();
  es.addEventListener('approvals', (ev) => emitApprovals(JSON.parse((ev as MessageEvent<string>).data) as AcpApprovals));
  es.addEventListener('state', (ev) => {
    const data = JSON.parse((ev as MessageEvent<string>).data) as { id: string };
    emitState(data.id, data);
  });
  // The browser retries by itself (`retry: 2000`); until it succeeds, a slow poll keeps the page from going stale.
  es.onerror = () => startFallback();
}

/** Listeners that join or leave in the same tick cause one reconnect, not one each. */
function schedule() {
  if (reconfigure) return;
  reconfigure = setTimeout(() => {
    reconfigure = null;
    connect();
  }, 0);
}

/** Subscribes to ACP approvals and, with `session`, to the state of that session. Returns the unsubscribe function. */
export function subscribeAcp(listener: Listener): () => void {
  listeners.add(listener);
  if (lastApprovals) listener.approvals?.(lastApprovals);
  if (listener.session && lastStates.has(listener.session)) listener.state?.(lastStates.get(listener.session));
  schedule();
  return () => {
    listeners.delete(listener);
    schedule();
  };
}
