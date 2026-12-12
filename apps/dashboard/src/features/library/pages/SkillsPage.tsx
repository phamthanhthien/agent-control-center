import { getRouteApi } from '@tanstack/react-router';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/hooks/useI18n';
import { SKILLS_PAGE_SIZE, useSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { ApplyBar } from '../components/ApplyBar';
import { LibraryGate } from '../components/LibraryGate';
import { SkillsList } from '../components/SkillsList';
import { useStagedSwitches } from '../hooks/useStagedSwitches';

const route = getRouteApi('/library/skills/');

/** Library > Skills: one page of skills with their global switch; a skill body is loaded when its preview opens. */
export function SkillsPage() {
  const { t } = useI18n();
  const { page = 1 } = route.useSearch();
  const navigate = route.useNavigate();
  const query = useSwitchesQuery((page - 1) * SKILLS_PAGE_SIZE, SKILLS_PAGE_SIZE);
  const switches = useStagedSwitches();
  const total = query.data?.skillsTotal ?? 0;
  const pages = Math.max(1, Math.ceil(total / SKILLS_PAGE_SIZE));
  const go = (next: number) => void navigate({ search: next <= 1 ? {} : { page: next }, resetScroll: false });
  return (
    <div data-page="library-skills" className="space-y-4">
      <PageHeader
        size="md"
        title={t('d.lib.skills.title')}
        sub={t('d.lib.skills.sub')}
        actions={<span className="mono hidden text-xs text-muted-foreground lg:inline">acc skill list</span>}
      />
      <LibraryGate query={query}>
        {query.data ? <SkillsList data={query.data} staged={switches.staged} onStage={switches.stage} /> : null}
        {pages > 1 ? (
          <nav className="flex items-center justify-between gap-2 text-xs text-muted-foreground" aria-label={t('s.s.pg.label')}>
            <span>{t('d.lib.skills.show', { a: query.data?.skills.length ?? 0, b: total })}</span>
            <span className="flex items-center gap-2">
              <Button type="button" size="compact" variant="secondary" disabled={page <= 1} onClick={() => go(page - 1)}>
                {t('s.s.pg.prev')}
              </Button>
              <span className="tabular-nums">{t('s.s.pg.of', { p: page, n: pages })}</span>
              <Button type="button" size="compact" variant="secondary" disabled={page >= pages} onClick={() => go(page + 1)}>
                {t('s.s.pg.next')}
              </Button>
            </span>
          </nav>
        ) : null}
      </LibraryGate>
      <ApplyBar changes={switches.changes} mutation={switches.mutation} onApply={switches.apply} onDiscard={switches.discard} />
    </div>
  );
}
