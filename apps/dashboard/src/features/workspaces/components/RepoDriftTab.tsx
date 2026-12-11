import { CodeCopy } from '@/components/common/CodeCopy';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import type { Drift } from '../lib/workspaces-state';

/** Drift of one workspace: the files that differ from what ACC wrote, and the command that restores them. */
export function RepoDriftTab({ id, open }: { id: string; open: Drift[] }) {
  const { t } = useI18n();
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{t('v.ws_drift_hint')}</p>
        {open.length ? <CodeCopy cmd={`acc restore ${id}`} className="w-72 py-1" /> : null}
      </div>
      {open.length === 0 ? (
        <Card size="flat" className="mt-4 px-4 py-10 text-center">
          <Icon n="check" className="mx-auto size-8 text-synced" />
          <p className="mt-2 text-[13px]">{t('v.ws_drift_none')}</p>
        </Card>
      ) : (
        <Card size="flat" className="mt-4 divide-y">
          {open.map((event) => (
            <div key={event.id} className="flex items-center gap-3 px-4 py-3">
              <StatusBadge kind="drift">{t('v.ws_edited')}</StatusBadge>
              <span className="mono flex-1 truncate text-[13px]">{event.path}</span>
              <span className="mono text-xs text-muted-foreground">
                {t('v.ws_drift_expected')} {event.expected.slice(0, 7)} {DOT} {t('v.ws_drift_actual')} {(event.actual ?? DASH).slice(0, 7)}
              </span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
