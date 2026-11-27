'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/lib/prefs';

const POLL_MS = 2500;

/**
 * Keeps a server-rendered page current: while `enabled` and the tab is visible, asks `/api/live` every 2.5 s whether the
 * data changed since `stamp` (the stamp the page was rendered with) and calls `router.refresh()` when it did. The page
 * shell stays static; only the dynamic part is re-rendered, and client state (search box, open turns) survives.
 * Returns true while polling is active, for the Live indicator.
 */
export function useLiveRefresh({ enabled, stamp, session }: { enabled: boolean; stamp: string; session?: string }): boolean {
  const router = useRouter();
  const [visible, setVisible] = useState(true);
  const known = useRef(stamp);

  useEffect(() => {
    known.current = stamp;
  }, [stamp]);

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
    let busy = false;
    const url = session ? `/api/live?session=${encodeURIComponent(session)}` : '/api/live';
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const res = await fetch(url, { cache: 'no-store' });
        const body = (await res.json()) as { stamp: string | null };
        if (!stopped && body.stamp && body.stamp !== known.current) {
          // Do not refresh again for the same change while the new render is in flight.
          known.current = body.stamp;
          router.refresh();
        }
      } catch {
        // The dashboard may be restarting. The next tick tries again.
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(tick, POLL_MS);
    void tick();
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [active, session, router]);

  return active;
}

/** Small "Live" chip with a pulsing dot. The pulse stops under prefers-reduced-motion (see `.pulse` in globals.css). */
export function LiveBadge({ on }: { on: boolean }) {
  const lang = useLocale();
  if (!on) return null;
  const tip = lang === 'vi' ? 'Tự cập nhật khi có sự kiện mới' : 'Updates by itself when new events arrive';
  return (
    <span className="chip st-running" role="status" title={tip}>
      <span className="pulse size-1.5 rounded-full bg-running" aria-hidden />
      {lang === 'vi' ? 'Trực tiếp' : 'Live'}
    </span>
  );
}
