import type { MemoryDetailResponse } from '@acc/server-client/browser';
import { AppLink } from '@/components/common/AppLink';
import { Ago } from '@/components/common/Ago';
import { R } from '@/components/common/Redact';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/hooks/useI18n';

type Source = MemoryDetailResponse['sources'][number];

/** The sessions a memory was taken from. A session past the content window keeps no link (`expired`). */
export function MemorySources({ sources, nowMs }: { sources: Source[]; nowMs: number }) {
  const { t } = useI18n();
  return (
    <ul className="divide-y">
      {sources.map((source) => (
        <li key={source.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
          {source.sessionId && !source.expired ? (
            <AppLink className="mono text-xs hover:underline" href={`/sessions/${encodeURIComponent(source.sessionId)}`}>
              {source.sessionId.slice(0, 8)}
            </AppLink>
          ) : (
            <span className="mono text-xs text-muted-foreground">{source.sessionId ? source.sessionId.slice(0, 8) : '—'}</span>
          )}
          {source.session ? (
            <span className="text-xs text-muted-foreground">
              {source.session.targetId} · <R kind="repo">{source.session.workspaceId}</R>
            </span>
          ) : null}
          <Badge variant="tag">{source.method}</Badge>
          {source.expired ? <Badge variant="disabled">{t('d.mem.src.expired')}</Badge> : null}
          <span className="ml-auto text-xs text-muted-foreground">
            <Ago iso={source.createdAt} nowMs={nowMs} />
          </span>
        </li>
      ))}
    </ul>
  );
}
