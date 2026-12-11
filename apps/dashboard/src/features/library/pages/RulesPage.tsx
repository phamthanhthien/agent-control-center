import { PageHeader } from '@/components/common/PageHeader';
import { useI18n } from '@/hooks/useI18n';
import { useSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { ApplyBar } from '../components/ApplyBar';
import { LibraryGate } from '../components/LibraryGate';
import { RulesList } from '../components/RulesList';
import { useStagedSwitches } from '../hooks/useStagedSwitches';

/** Library > Rules: every rule with its global switch. Changes are staged and applied together. */
export function RulesPage() {
  const { t } = useI18n();
  const query = useSwitchesQuery(0, 0);
  const switches = useStagedSwitches();
  return (
    <div data-page="library-rules" className="space-y-4">
      <PageHeader
        size="md"
        title={t('d.lib.rules.title')}
        sub={t('d.lib.rules.sub')}
        actions={<span className="mono hidden text-xs text-muted-foreground lg:inline">acc rule list</span>}
      />
      <LibraryGate query={query}>{query.data ? <RulesList data={query.data} staged={switches.staged} onStage={switches.stage} /> : null}</LibraryGate>
      <ApplyBar changes={switches.changes} mutation={switches.mutation} onApply={switches.apply} onDiscard={switches.discard} />
    </div>
  );
}
