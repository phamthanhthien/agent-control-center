import { FormSelect } from '@/components/common/FormSelect';
import { Html } from '@/components/common/Html';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { DEFAULT_RANGE, SESSION_STATUSES, type SessionsSearch, type SessionsSearchKey } from '../lib/sessions-search';

type FilterKey = Exclude<SessionsSearchKey, 'page'>;

/** The filter row of the list: repo, tool, feature, status, range and the three toggles. */
export function SessionsToolbar({
  search,
  repos,
  tools,
  features,
  setFilter,
  clear,
}: {
  search: SessionsSearch;
  repos: string[];
  tools: string[];
  features: string[];
  setFilter: (key: FilterKey, value: string | number | null) => void;
  clear: () => void;
}) {
  const { t } = useI18n();
  const sel = (id: string, label: string, value: string, key: FilterKey, options: [string, string][], empty?: string) => (
    <>
      <Label className="sr-only" htmlFor={id}>
        {label}
      </Label>
      <FormSelect
        id={id}
        value={value}
        emptyLabel={empty}
        onValueChange={(next) => setFilter(key, next || null)}
        options={options.map(([v, l]) => ({ value: v, label: l }))}
      />
    </>
  );
  const feature = search.feature ?? '';
  const toggle = (key: 'norules' | 'locked' | 'sub', icon: 'alert' | 'lock' | null, text: MessageKey) => (
    <Button
      type="button"
      variant={search[key] ? 'default' : 'secondary'}
      aria-pressed={Boolean(search[key])}
      onClick={() => setFilter(key, search[key] ? null : 1)}
    >
      {icon ? <Icon n={icon} /> : null}
      <Html k={text} />
    </Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
      <h2 id="h-list" className="mr-auto text-[15px] font-semibold">
        <Html k="s.s.list" />
      </h2>
      {sel(
        'f-repo',
        t('s.s.f.repo'),
        search.repo ?? '',
        'repo',
        repos.map((r) => [r, r]),
        t('s.s.all.repo')
      )}
      {sel(
        'f-tool',
        t('s.s.f.tool'),
        search.tool ?? '',
        'tool',
        tools.map((k) => [k, toolInfo(k)[0]]),
        t('s.s.all.tool')
      )}
      {features.length || feature
        ? sel(
            'f-feature',
            t('v.se_feature'),
            feature,
            'feature',
            [...new Set([...features, ...(feature ? [feature] : [])])].map((f) => [f, f]),
            t('v.se_feature_all')
          )
        : null}
      {sel(
        'f-status',
        t('s.s.f.status'),
        search.status ?? '',
        'status',
        SESSION_STATUSES.map((k) => [k, t(`s.s.st.${k}` as MessageKey)]),
        t('s.s.all.status')
      )}
      {sel('f-range', t('s.s.f.range'), String(search.range ?? DEFAULT_RANGE), 'range', [
        ['0', t('s.s.r.today')],
        ['7', t('s.s.r.7')],
        ['30', t('s.s.r.30')],
        ['180', t('s.s.r.180')],
      ])}
      {toggle('norules', 'alert', 's.s.f.norules')}
      {toggle('locked', 'lock', 's.s.f.locked')}
      {toggle('sub', null, 's.s.f.sub')}
      <Button type="button" variant="ghost" onClick={clear}>
        <Html k="s.s.f.clear" />
      </Button>
    </div>
  );
}
