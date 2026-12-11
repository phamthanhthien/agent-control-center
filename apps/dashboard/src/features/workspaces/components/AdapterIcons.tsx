import { Tip } from '@/components/common/Tip';
import { useI18n } from '@/hooks/useI18n';
import { ADAPTER_BADGE, ADAPTERS } from '../lib/adapters';

/** One letter badge per enabled adapter; a dashed one is off for this workspace (apps/web `AdapterIcons`). */
export function AdapterIcons({ adapters, enabled }: { adapters: string[]; enabled: readonly string[] }) {
  const { t } = useI18n();
  // Only the adapters that are switched on get an icon; one that is off is not drawn, not even greyed out.
  const shown = ADAPTERS.filter((adapter) => enabled.includes(adapter.id));
  const on = shown.filter((adapter) => adapters.includes(adapter.id));
  const off = shown.filter((adapter) => !adapters.includes(adapter.id));
  const names = (list: readonly { name: string }[]) => (list.length ? list.map((adapter) => adapter.name).join(', ') : t('m.ws.none'));
  const tip = `${t('m.ws.on')}: ${names(on)}. ${t('m.ws.off')}: ${names(off)}.`;
  return (
    <Tip raw={tip} className="inline-flex items-center gap-1.5">
      <span className="inline-flex items-center gap-1" aria-hidden="true">
        {shown.map((adapter) => (
          <span
            key={adapter.id}
            className={`grid size-5 place-items-center rounded-md text-[10px] font-semibold ${adapters.includes(adapter.id) ? ADAPTER_BADGE[adapter.chart] : 'border border-dashed text-muted-foreground/50'}`}
          >
            {adapter.letter}
          </span>
        ))}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        <b className="font-medium text-foreground">{on.length}</b>/{shown.length}
        <span className="sr-only"> {tip}</span>
      </span>
    </Tip>
  );
}
