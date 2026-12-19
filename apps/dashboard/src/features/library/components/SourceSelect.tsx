import { FormSelect } from '@/components/common/FormSelect';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { homeIdsIn, SOURCE_ALL, SOURCE_REGISTRY } from '../lib/source';

/**
 * The Library source filter: all sources, the registry (packaged items and the machine's own library), or one added home
 * (`home:<id>`). It lists the homes that hold at least one of `paths` and renders nothing when there are none, so a
 * machine without a home sees no new control.
 */
export function SourceSelect({
  paths,
  value,
  onChange,
  className,
}: {
  paths: readonly string[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const { t } = useI18n();
  const homes = homeIdsIn(paths);
  if (homes.length === 0) return null;
  return (
    <Label className={cn('flex items-center gap-2 text-xs text-muted-foreground', className)}>
      <span>{t('v.lib_src_label')}</span>
      <FormSelect
        value={value}
        aria-label={t('v.lib_src_label')}
        onValueChange={onChange}
        options={[
          { value: SOURCE_ALL, label: t('v.lib_src_all') },
          { value: SOURCE_REGISTRY, label: t('v.lib_src_registry') },
          ...homes.map((id) => ({ value: `home:${id}`, label: `home:${id}` })),
        ]}
      />
    </Label>
  );
}
