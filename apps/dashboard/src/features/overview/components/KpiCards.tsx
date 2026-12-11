import type { OverviewReport } from '@acc/server-client/browser';
import { AppLink } from '@/components/common/AppLink';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';

/** The three KPI cards: workspaces in sync, sessions that got rules this week, rules in the registry. */
export function KpiCards({ data }: { data: OverviewReport }) {
  const { t } = useI18n();
  const inSync = data.repos.filter((r) => r.status === 'synced').length;
  const handEdited = data.repos.filter((r) => r.status === 'drift').length;
  const { week, rules } = data;
  return (
    <section className="mt-6 grid grid-cols-3 gap-4" aria-label="KPI">
      <Card size="flat" render={<AppLink href="/workspaces" />} className="block p-5 hover:bg-accent/40">
        <p className="lbl">{t('v.ov_k_sync')}</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums">
          {inSync}
          <span className="text-lg text-muted-foreground"> / {data.repos.length}</span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{handEdited ? t('v.ov_k_sync_sub', { n: handEdited }) : t('v.ov_k_sync_sub0')}</p>
      </Card>
      <Card size="flat" render={<AppLink href="/sessions" />} className="block p-5 hover:bg-accent/40">
        <p className="lbl">{t('v.ov_k_sess')}</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums">
          {week.sessions ? (
            <>
              {Math.round((week.withRules / week.sessions) * 100)}
              <span className="text-lg text-muted-foreground">%</span>
            </>
          ) : (
            '—'
          )}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {week.sessions ? t('v.ov_k_sess_sub', { got: week.withRules, all: week.sessions, locked: week.locked }) : t('v.ov_k_sess_none')}
        </p>
      </Card>
      <Card size="flat" render={<AppLink href="/library/rules" />} className="block p-5 hover:bg-accent/40">
        <p className="lbl">{t('v.ov_k_rules')}</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums">{rules.total}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {t('v.ov_k_rules_sub', { shared: rules.shared, repo: rules.total - rules.shared, v: data.rulesVersion ?? '—' })}
        </p>
      </Card>
    </section>
  );
}
