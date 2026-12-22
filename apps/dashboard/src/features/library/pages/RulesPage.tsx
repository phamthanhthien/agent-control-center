import { getRouteApi } from '@tanstack/react-router';
import { ListFallback } from '@/components/common/PageFallback';
import { HashRedirect } from '@/components/layout/HashRedirect';
import { Segmented } from '@/components/common/Segmented';
import { useAllSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { AuditTab } from '../components/AuditTab';
import { LibraryGate } from '../components/LibraryGate';
import { RulesList } from '../components/SwitchList';
import { useAuditText } from '../hooks/useAuditText';

const REDIRECTS = { '#skills': '/library/skills' };

const route = getRouteApi('/library/rules/');

/** Library > Rules (apps/web app/library/rules/page.tsx): the list of rules, and the Audit tab (`?tab=audit`). */
export function RulesPage() {
  const query = useAllSwitchesQuery();
  const { tab } = route.useSearch();
  const navigate = route.useNavigate();
  const t = useAuditText();
  return (
    <>
      <HashRedirect map={REDIRECTS} />
      <LibraryGate query={query} fallback={<ListFallback rows={8} />}>
        {query.data ? (
          <div data-page="library-rules-tabs" className="space-y-4">
            <Segmented
              role="tablist"
              aria-label={t('au.tabs')}
              value={tab ?? 'rules'}
              onValueChange={(next) => void navigate({ search: next === 'audit' ? { tab: 'audit' } : {} })}
              options={[
                { value: 'rules', label: t('au.tab.rules'), id: 'rules-tab-rules' },
                { value: 'audit', label: t('au.tab.audit'), id: 'rules-tab-audit' },
              ]}
            />
            {tab === 'audit' ? <AuditTab workspaces={query.data.workspaces.map((workspace) => workspace.id)} /> : <RulesList data={query.data} />}
          </div>
        ) : null}
      </LibraryGate>
    </>
  );
}
