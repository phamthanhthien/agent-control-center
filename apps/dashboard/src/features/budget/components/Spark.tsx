import { useI18n } from '@/hooks/useI18n';
import { nf, sparkPath, trendChange, type TrendPoint } from '../lib/budget';

/** A 30-day line of one agent's budget; the text of its first and last point is the accessible name. */
export function Spark({ points }: { points: TrendPoint[] }) {
  const { t } = useI18n();
  const change = trendChange(points);
  if (!change) return <span className="text-xs text-muted-foreground">{t('b.trend.none')}</span>;
  const label = `${t('b.trend')}: ${change.first.day} ${nf(change.first.total)} \u2192 ${change.last.day} ${nf(change.last.total)}`;
  return (
    <svg viewBox="-2 -2 124 24" className="h-6 w-32 text-primary" role="img" aria-label={label}>
      <title>{label}</title>
      <polyline points={sparkPath(points, 120, 20)} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
