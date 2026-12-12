import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { CodeCopy } from '@/components/common/CodeCopy';
import { EmptyState } from '@/components/common/EmptyState';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import type { Drift } from '../lib/workspaces-state';

/** The "Drift" tab: the open events on the left, the selected file's hashes and the command that fixes it on the right. */
export function DriftPanel({ open, rulesVersion, repoCount }: { open: Drift[]; rulesVersion: string | null; repoCount: number }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  const current = open[Math.min(selected, Math.max(open.length - 1, 0))];
  const flag = (event: Drift) =>
    event.path.includes('bootstrap') ? t('m.ov.flag.bootstrap') : event.path.includes('mcp') ? t('m.ov.flag.mcp') : t('m.ov.flag.generated');
  return (
    <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
      <Card size="flat" className="overflow-hidden">
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
          <div>
            <h2 className="text-[15px] font-semibold">{t('m.ws.df')}</h2>
            <p className="text-xs text-muted-foreground">{t('m.hint.ws.df')}</p>
          </div>
          <StatusBadge kind="drift" tip="st_drift">
            <Icon n="alert" />
            {t('m.ov.open', { n: open.length })}
          </StatusBadge>
        </div>
        {open.length ? (
          <ul className="divide-y text-[13px]" role="listbox" aria-label={t('m.ws.df')}>
            {open.map((event, i) => (
              <li key={event.id} role="option" aria-selected={i === selected}>
                <button
                  type="button"
                  onClick={() => setSelected(i)}
                  className={`w-full border-l-2 px-4 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${i === selected ? 'border-primary bg-accent/60' : 'border-transparent hover:bg-accent/40'}`}
                >
                  <p className="mono truncate">{event.path}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <span className="mono">
                      <R>{event.workspaceId}</R>
                    </span>{' '}
                    {DOT} {flag(event)} {DOT} <span className="mono">{event.detectedBy}</span>
                  </p>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-4 py-12 text-center">
            <Icon n="check" className="mx-auto size-8 text-synced" />
            <p className="mt-2 text-sm font-medium">{t('m.ws.df.none')}</p>
            <p className="text-xs text-muted-foreground">{t('m.ws.df.none.h')}</p>
          </div>
        )}
        <div className="border-t bg-muted/40 px-4 py-2.5">
          <CodeCopy cmd="acc restore --all" className="py-1" />
        </div>
      </Card>

      {current ? (
        <Card size="flat" className="min-w-0 overflow-hidden">
          <div className="border-b px-4 py-3">
            <p className="mono truncate text-[13px] font-medium">{current.path}</p>
            <p className="text-xs text-muted-foreground">
              <Tip k="hash_expected">{t('v.ws_drift_expected')}</Tip> <span className="mono">{current.expected.slice(0, 7)}</span> (rules@{rulesVersion ?? DASH}
              ) {DOT} <Tip k="hash_actual">{t('v.ws_drift_actual')}</Tip> <span className="mono">{(current.actual ?? DASH).slice(0, 7)}</span> {DOT}{' '}
              {t('d.ws.detected_by')} <span className="mono">{current.detectedBy}</span> {DOT} {t('m.ws.c.machine')}{' '}
              <span className="mono">
                <R kind="machine">{current.machineId}</R>
              </span>{' '}
              {DOT}{' '}
              <Link to="/workspaces/$id" params={{ id: current.workspaceId }} className="mono hover:underline">
                <R>{current.workspaceId}</R>
              </Link>
            </p>
          </div>
          <div className="flex items-start gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
            <Icon n="lock" className="mt-0.5 text-primary" />
            <p>{t('d.ws.drift_note')}</p>
          </div>
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('m.ws.nodiff')}</p>
          <div className="space-y-2 border-t px-4 py-3">
            <p className="lbl">{t('d.ws.drift_fix')}</p>
            <CodeCopy cmd={`acc sync ${current.workspaceId} --force${current.targetId ? ` --target ${current.targetId}` : ''}`} />
          </div>
        </Card>
      ) : (
        <EmptyState
          icon="check"
          title={repoCount === 1 ? t('d.ws.nodrift_one') : t('d.ws.nodrift_n', { n: repoCount })}
          text={t('d.ws.nodrift_text', { v: rulesVersion ?? DASH })}
          cli="acc sync --all --dry-run"
        />
      )}
    </div>
  );
}
