import type { ReactNode } from 'react';
import type { OverviewReport } from '@acc/server-client/browser';
import { AppLink } from '@/components/common/AppLink';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { RepoList } from './RepoList';

interface Attention {
  key: string;
  chip: string;
  tone: 'drift' | 'error';
  body: ReactNode;
  action: { label: string; href: string };
}

/** "Needs attention": open drift and tools whose hooks never fired. */
export function AttentionCard({ data }: { data: OverviewReport }) {
  const { t, rich } = useI18n();
  const items: Attention[] = [];
  if (data.drift.files > 0) {
    const repos = data.drift.repos;
    items.push({
      key: 'drift',
      chip: t('v.ov_drift_chip'),
      tone: 'drift',
      body: rich(
        'v.ov_drift_text',
        { repos: <RepoList ids={repos} /> },
        { files: data.drift.files === 1 ? t('v.ov_drift_files_one') : t('v.ov_drift_files_n', { n: data.drift.files }) }
      ),
      action: { label: t('v.ov_review'), href: repos.length === 1 ? `/workspaces/${encodeURIComponent(repos[0] ?? '')}?tab=drift` : '/workspaces#drift' },
    });
  }
  for (const silent of data.silentHooks) {
    const name = toolInfo(silent.tool)[0];
    items.push({
      key: `hooks:${silent.tool}`,
      chip: t('v.ov_hooks_chip'),
      tone: 'error',
      body:
        silent.repos.length === 1
          ? rich('v.ov_hooks_text_one', { repo: <RepoList ids={[silent.repos[0] ?? '']} /> }, { tool: name })
          : t('v.ov_hooks_text', { tool: name, n: silent.repos.length }),
      action: { label: t('v.ov_check'), href: '/settings/health' },
    });
  }
  return (
    <Card size="flat" render={<section aria-labelledby="h-needs" />} className="mt-6">
      <div className="flex items-center justify-between px-5 pt-4">
        <h2 id="h-needs" className="text-[15px] font-semibold">
          {t('v.ov_needs')}
        </h2>
        <span className="text-xs text-muted-foreground">{items.length === 1 ? t('v.ov_needs_one') : t('v.ov_needs_n', { n: items.length })}</span>
      </div>
      {items.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <Icon n="check" className="mx-auto size-8 text-synced" />
          <p className="mt-2 text-[13px] text-muted-foreground">{t('v.ov_needs_none')}</p>
        </div>
      ) : (
        <ul className="mt-2 divide-y">
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-3 px-5 py-3">
              <StatusBadge kind={item.tone}>{item.chip}</StatusBadge>
              <p className="flex-1 text-[13px]">{item.body}</p>
              <Button variant="secondary" render={<AppLink href={item.action.href} />} nativeButton={false}>
                {item.action.label}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
