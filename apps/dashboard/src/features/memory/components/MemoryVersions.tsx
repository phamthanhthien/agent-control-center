import type { MemoryDetailResponse } from '@acc/server-client/browser';
import { Ago } from '@/components/common/Ago';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';

type Version = MemoryDetailResponse['versions'][number];

/** Every version of a memory, newest first, with a word diff against the one before. */
export function MemoryVersions({ versions, nowMs }: { versions: Version[]; nowMs: number }) {
  const { t } = useI18n();
  return (
    <ol className="divide-y">
      {versions.map((version) => (
        <li key={version.version} className="space-y-1.5 px-4 py-3 text-[13px]">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="tag">v{version.version}</Badge>
            <span>{t('d.mem.by', { who: version.changedBy })}</span>
            <Ago iso={version.createdAt} nowMs={nowMs} />
            {version.reason ? <span>· {version.reason}</span> : null}
          </div>
          <p>
            {version.diff
              ? version.diff.map((part, index) => (
                  <span
                    key={index}
                    className={cn(part.added && 'rounded-sm bg-synced/15 text-synced', part.removed && 'rounded-sm bg-error/15 text-error line-through')}
                  >
                    {part.value}
                  </span>
                ))
              : version.text}
          </p>
        </li>
      ))}
    </ol>
  );
}
