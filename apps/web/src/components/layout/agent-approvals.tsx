'use client';

import { useEffect, useRef, useState } from 'react';
import { StatusBadge } from '@/components/common/status-badge';
import { useV } from '@/lib/i18n/use-i18n';
import { V } from '@/lib/i18n/v4';
import { useLocale } from '@/lib/prefs';

const POLL_MS = 2000;
const ASKED_KEY = 'acc-notify-asked';

export interface PendingCard {
  id: string;
  sessionId: string;
  title: string;
}

/** Approvals waiting over every ACP session, from /api/acp. Polls while mounted; null until the first answer. */
export function usePendingApprovals(): PendingCard[] | null {
  const [items, setItems] = useState<PendingCard[] | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const lang = useLocale();
  const title = useRef(V.acp_notify_title[lang]);
  useEffect(() => {
    title.current = V.acp_notify_title[lang];
  }, [lang]);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await fetch('/api/acp', { cache: 'no-store' });
        if (!res.ok) return;
        const body = (await res.json()) as { approvals: { enabled: boolean; items: PendingCard[] } };
        if (stopped) return;
        const next = body.approvals.items;
        setItems(next);
        // A request that was not there at the last poll, while this tab is hidden: tell the person who is somewhere else.
        const before = seen.current;
        seen.current = new Set(next.map((item) => item.id));
        if (before && document.visibilityState === 'hidden' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          for (const card of next) {
            if (!before.has(card.id)) new Notification(title.current, { body: card.title, tag: card.id });
          }
        }
      } catch {
        // The dashboard may be restarting. The next poll tries again.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  return items;
}

/** Ask the browser for permission to show notifications, once per browser, from a click (the Agents page start and send buttons). */
export function askNotificationPermissionOnce(): void {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
    if (localStorage.getItem(ASKED_KEY) === '1') return;
    localStorage.setItem(ASKED_KEY, '1');
    void Notification.requestPermission();
  } catch {
    // A browser that blocks storage or notifications: the badge still works.
  }
}

/** "Waiting for approval" count next to the Agents item of the sidebar. Renders nothing when no request waits. */
export function ApprovalBadge() {
  const v = useV();
  const items = usePendingApprovals();
  const count = items?.length ?? 0;
  if (count === 0) return null;
  return (
    <StatusBadge kind="drift" className="px-1.5" title={v('acp_badge_title', { n: count })} role="status">
      {count}
    </StatusBadge>
  );
}
