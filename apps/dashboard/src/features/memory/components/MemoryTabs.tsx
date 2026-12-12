import type { MemoryListResponse } from '@acc/server-client/browser';
import { Button } from '@/components/ui/button';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { memoryTabCount } from '../lib/memory-format';
import { MEMORY_TABS, type MemoryTab } from '../lib/memory-search';

/** The four tabs of the Memory page. Each switches the list through the URL (`?tab=`). */
export function MemoryTabs({ active, counts, onTab }: { active: MemoryTab; counts: MemoryListResponse['counts']; onTab: (tab: MemoryTab) => void }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t('d.mem.tabs')} className="flex flex-wrap gap-1.5">
      {MEMORY_TABS.map((tab) => {
        const count = memoryTabCount(counts, tab);
        return (
          <Button key={tab} type="button" variant={tab === active ? 'default' : 'secondary'} aria-pressed={tab === active} onClick={() => onTab(tab)}>
            {t(`d.mem.tab.${tab}` as MessageKey)}
            {count !== null ? <span className="mono text-xs opacity-80">{count}</span> : null}
          </Button>
        );
      })}
    </div>
  );
}
