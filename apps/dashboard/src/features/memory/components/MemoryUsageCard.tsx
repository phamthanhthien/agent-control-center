import type { MemoryDetailResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/hooks/useI18n';

/** How often agents were handed this memory, by which path, and to which sessions. */
export function MemoryUsageCard({ detail }: { detail: MemoryDetailResponse }) {
  const { t } = useI18n();
  const { usage, recallSessions, nowMs } = detail;
  if (usage.total === 0) return <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.mem.usage.none')}</p>;
  return (
    <div className="space-y-3 px-4 py-3 text-[13px]">
      <p>
        {t('d.mem.usage.total', { n: usage.total, s: usage.sessions })} · <Ago iso={usage.lastAt} nowMs={nowMs} />
      </p>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(usage.byPath)
          .filter(([, n]) => n > 0)
          .map(([path, n]) => (
            <Badge key={path} variant="tag">
              {path} ×{n}
            </Badge>
          ))}
      </div>
      {recallSessions.length > 0 ? (
        <ul className="divide-y rounded-md border">
          {recallSessions.map((session) => (
            <li key={session.sessionId} className="flex items-center gap-2 px-3 py-2 text-xs">
              <Link className="mono hover:underline" to="/memory/sessions/$id" params={{ id: session.sessionId }}>
                {session.sessionId.slice(0, 8)}
              </Link>
              <span className="text-muted-foreground">×{session.count}</span>
              <span className="ml-auto text-muted-foreground">
                <Ago iso={session.lastAt} nowMs={nowMs} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
