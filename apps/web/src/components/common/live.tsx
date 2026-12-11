'use client';

import { useRouter } from 'next/navigation';
import { startTransition, useEffect, useRef, useState } from 'react';
import { StatusBadge } from './status-badge';
import { useLocale } from '@/lib/prefs';
import type { SessionLive, StreamRow } from '@/lib/server/sessions';

const POLL_MS = 2500;
/** Failed connections in a row before the page gives up on SSE and polls. */
const MAX_FAILS = 4;
const BACKOFF_MS = [1000, 2000, 4000, 8000];
/** While polling, try the stream again after this long. */
const RETRY_STREAM_MS = 60_000;
const LAYOUT_REFRESH_MS = 400;

/** `live`: stream open. `reconnecting`: stream lost, trying again. `polling`: stream gave up, 2.5 s polling instead. */
export type LiveState = 'off' | 'live' | 'reconnecting' | 'polling';

export interface LiveOptions {
  enabled: boolean;
  /** Stamp the page was rendered with. Used to catch changes that happened before the stream connected, and by polling. */
  stamp: string;
  /** Session id for the detail page; absent on the sessions list. */
  session?: string;
  /** Highest event seq already on the page. New rows come after it. */
  since?: number;
  /** Seqs of the rows the page shows as running. The stream sends each again, as an update, when it ends. */
  open?: number[];
  /** New timeline rows and turn events, folded into the client store without re-rendering the page. */
  onRows?: (rows: StreamRow[]) => void;
  /** Current status and counters of the session, sent when the stream opens and whenever they change. */
  onSession?: (live: SessionLive) => void;
  /** A row that was sent before and changed in place: it replaces the row with the same seq. */
  onUpdate?: (row: StreamRow) => void;
}

/**
 * Keeps a page current over Server-Sent Events while `enabled` and the tab is visible. On a session page everything
 * arrives over the stream: rows and turn events go to `onRows`, status and counters to `onSession`, and the page asks
 * the server for a fresh render only once, when the session ends. The sessions list triggers one throttled
 * `router.refresh()` per change. The stream closes when the tab is hidden or `enabled` turns false, reconnects with backoff, and
 * falls back to the old 2.5 s polling of `/api/live` after repeated failures. Returns the state for the Live indicator.
 */
export function useLiveRefresh({ enabled, stamp, session, since = 0, open, onRows, onSession, onUpdate }: LiveOptions): LiveState {
  const router = useRouter();
  const [visible, setVisible] = useState(true);
  const [state, setState] = useState<LiveState>('off');
  const known = useRef(stamp);
  const lastSeq = useRef(since);
  const rowsCb = useRef(onRows);
  const sessionCb = useRef(onSession);
  const updateCb = useRef(onUpdate);
  const openRef = useRef<number[]>(open ?? []);
  const endedSeen = useRef(false);

  useEffect(() => {
    known.current = stamp;
  }, [stamp]);
  useEffect(() => {
    lastSeq.current = Math.max(lastSeq.current, since);
  }, [since]);
  useEffect(() => {
    rowsCb.current = onRows;
    sessionCb.current = onSession;
    updateCb.current = onUpdate;
    openRef.current = open ?? [];
  });

  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  const active = enabled && visible;
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let source: EventSource | null = null;
    let fails = 0;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let retryStream: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const probeUrl = session ? `/api/live?session=${encodeURIComponent(session)}` : '/api/live';

    // One render for a burst of changes; a pending refresh absorbs the ones that follow.
    const refreshSoon = (delay: number) => {
      if (refreshTimer || stopped) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        if (!stopped) startTransition(() => router.refresh());
      }, delay);
    };

    // Compares the page's stamp with the server's. Catches what changed between rendering the page and connecting.
    let busy = false;
    const probe = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await fetch(probeUrl, { cache: 'no-store' });
        const body = (await res.json()) as { stamp: string | null };
        if (!stopped && body.stamp && body.stamp !== known.current) {
          // Do not refresh again for the same change while the new render is in flight.
          known.current = body.stamp;
          startTransition(() => router.refresh());
        }
      } catch {
        // The dashboard may be restarting. The next probe tries again.
      } finally {
        busy = false;
      }
    };

    const startPolling = () => {
      setState('polling');
      void probe();
      pollTimer = setInterval(() => void probe(), POLL_MS);
      retryStream = setTimeout(() => {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = undefined;
        fails = 0;
        connect();
      }, RETRY_STREAM_MS);
    };

    const lost = () => {
      source?.close();
      source = null;
      fails += 1;
      if (fails >= MAX_FAILS) {
        startPolling();
        return;
      }
      setState('reconnecting');
      reconnect = setTimeout(connect, BACKOFF_MS[Math.min(fails - 1, BACKOFF_MS.length - 1)]);
    };

    const connect = () => {
      if (stopped) return;
      if (typeof EventSource === 'undefined') {
        startPolling();
        return;
      }
      const params = new URLSearchParams();
      if (session) params.set('session', session);
      // The browser sends Last-Event-ID only for its own reconnects; a fresh connection says where it left off here.
      if (session && lastSeq.current > 0) params.set('since', String(lastSeq.current));
      if (session && openRef.current.length > 0) params.set('open', openRef.current.slice(0, 100).join(','));
      const es = new EventSource(`/api/live/stream?${params}`);
      source = es;
      es.onopen = () => {
        fails = 0;
        setState('live');
        // A session stream sends its current state first. Only the list needs a probe for what changed before it connected.
        if (!session) void probe();
      };
      es.addEventListener('event', (ev) => {
        const row = JSON.parse((ev as MessageEvent<string>).data) as StreamRow;
        if (row.seq <= lastSeq.current) return;
        lastSeq.current = row.seq;
        if (row.row || row.turn) rowsCb.current?.([row]);
        // The end of a turn is when the server reads the files the shell changed back from git: show them.
        if (row.turn?.type === 'turn.stop' && session) refreshSoon(LAYOUT_REFRESH_MS);
      });
      // The server says this client resumed from another server instance: its position may be wrong, so refetch the page.
      es.addEventListener('resync', () => refreshSoon(LAYOUT_REFRESH_MS));
      es.addEventListener('update', (ev) => {
        updateCb.current?.(JSON.parse((ev as MessageEvent<string>).data) as StreamRow);
      });
      es.addEventListener('session', (ev) => {
        const body = JSON.parse((ev as MessageEvent<string>).data) as Partial<SessionLive>;
        if (!session) {
          refreshSoon(LAYOUT_REFRESH_MS);
          return;
        }
        if (body.status && body.counters) sessionCb.current?.(body as SessionLive);
        if (body.status === 'running') endedSeen.current = false;
        // The end of a session is the one time the server render is needed: end reason, final duration, file table.
        if ((body.status === 'ended' || body.status === 'error') && !endedSeen.current) {
          endedSeen.current = true;
          refreshSoon(LAYOUT_REFRESH_MS);
        }
      });
      es.onerror = () => lost();
    };

    connect();
    return () => {
      stopped = true;
      source?.close();
      clearTimeout(reconnect);
      clearTimeout(retryStream);
      clearTimeout(refreshTimer);
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [active, session, router]);

  return active ? state : 'off';
}

/** Small "Live" chip with a pulsing dot, or "Reconnectingâ€¦" while the stream is down. The pulse stops under prefers-reduced-motion. */
export function LiveBadge({ state }: { state: LiveState }) {
  const lang = useLocale();
  if (state === 'off') return null;
  if (state === 'reconnecting')
    return (
      <StatusBadge kind="drift" role="status" title={lang === 'vi' ? 'Máº¥t káº¿t ná»‘i, Ä‘ang thá»­ láº¡i' : 'Connection lost, trying again'}>
        {lang === 'vi' ? 'Äang káº¿t ná»‘i láº¡iâ€¦' : 'Reconnectingâ€¦'}
      </StatusBadge>
    );
  const tip = lang === 'vi' ? 'Tá»± cáº­p nháº­t khi cÃ³ sá»± kiá»‡n má»›i' : 'Updates by itself when new events arrive';
  return (
    <StatusBadge kind="running" role="status" title={tip}>
      <span className="pulse size-1.5 rounded-full bg-running" aria-hidden />
      {lang === 'vi' ? 'Trá»±c tiáº¿p' : 'Live'}
    </StatusBadge>
  );
}
