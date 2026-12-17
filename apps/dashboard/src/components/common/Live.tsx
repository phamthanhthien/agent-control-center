import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { startTransition, useEffect, useRef, useState } from 'react';
import { StatusBadge } from './StatusBadge';
import { useLocale } from '@/hooks/usePrefs';
import { getSessionEvents, getSessionSummary, getSessionsStamp } from '@/services/api/sessions';
import type { SessionLive, StreamRow } from '@/services/api/types';

const POLL_MS = 2500;
/** Failed probes in a row before the badge says the connection is lost. */
const MAX_FAILS = 2;
const LAYOUT_REFRESH_MS = 400;
/** Rows read per events request while catching up. */
const EVENTS_PAGE = 500;

/** `live`: the page follows the server. `reconnecting`: the server did not answer, trying again. `polling` is kept for the badge API. */
export type LiveState = 'off' | 'live' | 'reconnecting' | 'polling';

export interface LiveOptions {
  enabled: boolean;
  /** Stamp the page was rendered with. Used to catch changes that happened before the first probe. */
  stamp: string;
  /** Session id for the detail page; absent on the sessions list. */
  session?: string;
  /** Highest event seq already on the page. New rows come after it. */
  since?: number;
  /** Seqs of the rows the page shows as running (apps/web sends them to its stream; the polling here refetches instead). */
  open?: number[];
  /** New timeline rows and turn events, folded into the client store without re-rendering the page. */
  onRows?: (rows: StreamRow[]) => void;
  /** Current status and counters of the session (apps/web's stream sends them; here the refetched page carries them). */
  onSession?: (live: SessionLive) => void;
  /** A row that was sent before and changed in place (apps/web's stream only). */
  onUpdate?: (row: StreamRow) => void;
}

/**
 * Keeps a page current while `enabled` and the tab is visible. apps/web streams over Server-Sent Events from its own
 * process; the local server has no sessions stream, so this polls the same stamps every 2.5 s: GET /api/v1/sessions/stamp
 * on the list, GET /api/v1/sessions/:id on a session page. When a session's stamp moves, its new timeline rows are read
 * (GET /api/v1/sessions/:id/events?after=) and folded in at once through `onRows`, and the page's reads are refetched once
 * per burst for status, counters and files. Returns the state for the Live indicator.
 */
export function useLiveRefresh({ enabled, stamp, session, since = 0, onRows }: LiveOptions): LiveState {
  const router = useRouter();
  const [visible, setVisible] = useState(true);
  const [state, setState] = useState<LiveState>('off');
  const known = useRef(stamp);
  const lastSeq = useRef(since);
  const rowsCb = useRef(onRows);

  useEffect(() => {
    known.current = stamp;
  }, [stamp]);
  useEffect(() => {
    lastSeq.current = Math.max(lastSeq.current, since);
  }, [since]);
  useEffect(() => {
    rowsCb.current = onRows;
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
    let fails = 0;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    setState('live');

    // One refetch for a burst of changes; a pending refresh absorbs the ones that follow.
    const refreshSoon = (delay: number) => {
      if (refreshTimer || stopped) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        if (!stopped) startTransition(() => router.refresh());
      }, delay);
    };

    // New rows of the session after the highest seq on the page.
    const readRows = async (id: string) => {
      for (;;) {
        const page = await getSessionEvents(id, lastSeq.current, EVENTS_PAGE);
        const rows = page.rows.filter((row) => row.seq > lastSeq.current);
        if (stopped || rows.length === 0) return;
        lastSeq.current = Math.max(lastSeq.current, ...rows.map((row) => row.seq));
        rowsCb.current?.(rows.filter((row) => row.row || row.turn));
        if (rows.length < EVENTS_PAGE) return;
      }
    };

    let busy = false;
    const probe = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const next = session ? (await getSessionSummary(session)).stamp : (await getSessionsStamp()).stamp;
        fails = 0;
        if (!stopped) setState('live');
        if (!stopped && next && next !== known.current) {
          // Do not refresh again for the same change while the refetch is in flight.
          known.current = next;
          if (session) await readRows(session);
          refreshSoon(session ? LAYOUT_REFRESH_MS : 0);
        }
      } catch {
        // The server may be restarting. The next probe tries again.
        fails += 1;
        if (!stopped && fails >= MAX_FAILS) setState('reconnecting');
      } finally {
        busy = false;
      }
    };

    void probe();
    const timer = setInterval(() => void probe(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(refreshTimer);
    };
  }, [active, session, router]);

  return active ? state : 'off';
}

/** Small "Live" chip with a pulsing dot, or "Reconnecting…" while the stream is down. The pulse stops under prefers-reduced-motion. */
export function LiveBadge({ state }: { state: LiveState }) {
  const lang = useLocale();
  if (state === 'off') return null;
  if (state === 'reconnecting')
    return (
      <StatusBadge kind="drift" role="status" title={lang === 'vi' ? 'Mất kết nối, đang thử lại' : 'Connection lost, trying again'}>
        {lang === 'vi' ? 'Đang kết nối lại…' : 'Reconnecting…'}
      </StatusBadge>
    );
  const tip = lang === 'vi' ? 'Tự cập nhật khi có sự kiện mới' : 'Updates by itself when new events arrive';
  return (
    <StatusBadge kind="running" role="status" title={tip}>
      <span className="pulse size-1.5 rounded-full bg-running" aria-hidden />
      {lang === 'vi' ? 'Trực tiếp' : 'Live'}
    </StatusBadge>
  );
}
