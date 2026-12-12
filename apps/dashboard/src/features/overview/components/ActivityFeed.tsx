import type { ReactNode } from 'react';
import type { OverviewFeedItem, OverviewReport } from '@acc/server-client/browser';
import { Ago } from '@/components/common/Ago';
import { Icon, type IconName } from '@/components/common/Icon';
import { Card } from '@/components/ui/card';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { RepoName } from './RepoList';

const SWITCH_KEY: Record<'on' | 'off' | 'inherit', MessageKey> = { on: 'v.sw_hist_on', off: 'v.sw_hist_off', inherit: 'v.sw_hist_inherit' };

function useFeedLine() {
  const { t, rich } = useI18n();
  return (item: OverviewFeedItem, nowMs: number): { icon: IconName; tone: string; text: ReactNode; sub: ReactNode } => {
    if (item.kind === 'run')
      return {
        icon: item.ok ? 'check' : 'x',
        tone: item.ok ? 'text-synced' : 'text-error',
        text: item.ok
          ? rich('v.ov_act_sync_ok', { ws: <RepoName id={item.workspaceId} /> }, { n: item.files })
          : rich('v.ov_act_sync_fail', { ws: <RepoName id={item.workspaceId} /> }),
        sub: (
          <>
            <Ago iso={item.at} nowMs={nowMs} /> · rules@{item.rulesVersion}
          </>
        ),
      };
    if (item.kind === 'session')
      return {
        icon: 'messages',
        tone: item.gotRules ? 'text-running' : 'text-muted-foreground',
        text: (
          <>
            {rich('v.ov_act_session', { ws: <RepoName id={item.repo} /> }, { tool: toolInfo(item.tool)[0] })},{' '}
            {item.gotRules ? t('v.ov_act_session_rules') : t('v.ov_act_session_norules')}
          </>
        ),
        sub: (
          <>
            <Ago iso={item.at} nowMs={nowMs} /> · {t('v.ov_act_calls', { n: item.calls })}
          </>
        ),
      };
    const key = SWITCH_KEY[item.to];
    return {
      icon: 'settings',
      tone: 'text-muted-foreground',
      text: item.workspaceId
        ? rich(key, { ws: <RepoName id={item.workspaceId} /> }, { id: item.id, where: t('v.sw_hist_in') })
        : t(key, { id: item.id, where: t('v.sw_hist_global') }),
      sub: <Ago iso={item.at} nowMs={nowMs} />,
    };
  };
}

/** Recent activity: sync runs, sessions and switch changes, newest first. */
export function ActivityFeed({ data }: { data: OverviewReport }) {
  const { t } = useI18n();
  const line = useFeedLine();
  return (
    <Card size="flat" className="col-span-2">
      <div className="flex items-center justify-between px-5 py-4">
        <h2 className="text-[15px] font-semibold">{t('v.ov_act_title')}</h2>
        <span className="text-xs text-muted-foreground">{t('v.ov_act_sub')}</span>
      </div>
      {data.feed.length === 0 ? (
        <div className="px-5 pb-8 text-center">
          <Icon n="activity" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">{t('v.ov_act_none')}</p>
          <p className="text-xs text-muted-foreground">{t('v.ov_act_none_h')}</p>
        </div>
      ) : (
        <ol className="space-y-4 px-5 pb-5 text-[13px]" aria-live="polite">
          {data.feed.map((item) => {
            const view = line(item, data.nowMs);
            return (
              <li key={`${item.kind}:${item.at}:${item.id}`} className="flex gap-3">
                <Icon n={view.icon} className={`mt-0.5 ${view.tone}`} />
                <div className="min-w-0">
                  <p>{view.text}</p>
                  <p className="text-xs text-muted-foreground">{view.sub}</p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
