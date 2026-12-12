import type { SessionsPageResponse } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { StatCard } from '@/components/common/StatCard';
import { useI18n } from '@/hooks/useI18n';

/** Today's sessions, rules coverage, locked edits and failures; each card opens the matching filter. */
export function SessionsKpis({ kpis }: { kpis: SessionsPageResponse['kpis'] }) {
  const { t } = useI18n();
  const n = kpis.today;
  const got = kpis.withRules;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Summary">
      <StatCard label={t('s.s.k.today')} value={n} sub={t('s.s.k.run', { n: kpis.running })} link={<Link to="/sessions" search={{ range: 0 }} />} />
      <StatCard
        label={t('s.s.k.rules')}
        value={n ? `${Math.round((got / n) * 100)}%` : '—'}
        sub={`${got} ${t('s.s.k.of', { n })}`}
        link={<Link to="/sessions" search={{ range: 0, norules: 1 }} />}
        tip="rules_source"
      />
      <StatCard
        label={t('s.s.k.locked')}
        value={kpis.locked}
        sub={t('s.s.k.open')}
        link={<Link to="/sessions" search={{ locked: 1, range: 0 }} />}
        tone={kpis.locked ? 'text-error' : ''}
        tip="locked_edit"
      />
      <StatCard label={t('s.s.k.fail')} value={kpis.failures} sub={t('s.s.k.across', { n })} link={<Link to="/sessions" search={{ range: 0 }} />} />
    </div>
  );
}
