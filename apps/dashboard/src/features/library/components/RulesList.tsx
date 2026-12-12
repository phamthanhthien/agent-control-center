import { useMemo, useState } from 'react';
import type { SwitchDataPage } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/hooks/useI18n';
import { groupRules, type StagedSwitches, type SwitchRow } from '../lib/switch-state';
import { SwitchListRow } from './SwitchRows';

type Stage = (row: SwitchRow, workspaceId: string | null, state: 'on' | 'off' | 'inherit') => void;

/** The rules, grouped (locked, shared, repo sets, projects), each with its global switch. */
export function RulesList({ data, staged, onStage }: { data: SwitchDataPage; staged: StagedSwitches; onStage: Stage }) {
  const { t } = useI18n();
  const [filter, setFilter] = useState('');
  const groups = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const rules = needle ? data.rules.filter((rule) => `${rule.id} ${rule.title} ${rule.description}`.toLowerCase().includes(needle)) : data.rules;
    return groupRules(rules);
  }, [data.rules, filter]);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Label className="sr-only" htmlFor="lib-rule-filter">
          {t('d.lib.filter')}
        </Label>
        <Input
          id="lib-rule-filter"
          type="search"
          value={filter}
          placeholder={t('d.lib.filter')}
          className="max-w-xs"
          onChange={(event) => setFilter(event.target.value)}
        />
        <span className="text-xs text-muted-foreground">{t('d.lib.rules_n', { n: data.rules.length })}</span>
      </div>
      {groups.length === 0 ? (
        <Card size="flat" render={<p />} className="px-4 py-8 text-center text-[13px] text-muted-foreground">
          {t('d.lib.none')}
        </Card>
      ) : null}
      {groups.map((group) => (
        <Card key={group.key} size="flat" render={<section aria-labelledby={`g-${group.key}`} />} className="overflow-hidden">
          <h2 id={`g-${group.key}`} className="border-b px-4 py-2.5 text-[13px] font-semibold">
            {group.kind === 'locked'
              ? t('d.lib.group.locked')
              : group.kind === 'shared'
                ? t('d.lib.group.shared')
                : group.kind === 'repo'
                  ? t('d.lib.group.repo', { name: group.name ?? '' })
                  : t('d.lib.group.project', { name: group.name ?? '' })}
          </h2>
          <ul className="divide-y">
            {group.rules.map((rule) => (
              <SwitchListRow
                key={rule.id}
                data={data}
                row={rule}
                staged={staged}
                onStage={onStage}
                heading={
                  <Link className="hover:underline" to="/library/rules/$id" params={{ id: rule.id }}>
                    {rule.title}
                  </Link>
                }
                badges={<Badge variant="tag">{rule.activation}</Badge>}
              />
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
