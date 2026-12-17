import { useState } from 'react';
import { Segmented } from '@/components/common/Segmented';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/hooks/useI18n';
import { isDay, PRESETS, type UsageRangeChoice } from '@/lib/usage-range';

/** Date range of the page: a preset, or a custom `from` and `to`. Both live in the URL. */
export function RangeBar({
  range,
  onPreset,
  onCustom,
}: {
  range: UsageRangeChoice;
  onPreset: (preset: (typeof PRESETS)[number]) => void;
  onCustom: (from: string, to: string) => void;
}) {
  const { t } = useI18n();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [bad, setBad] = useState(false);
  const apply = () => {
    if (!isDay(from) || !isDay(to)) return setBad(true);
    setBad(false);
    onCustom(from, to);
  };
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Segmented
        aria-label={t('i.range')}
        value={range.preset === 'custom' ? '' : range.preset}
        onValueChange={(value) => onPreset(value as (typeof PRESETS)[number])}
        options={PRESETS.map((kind) => ({ value: kind, label: t(`i.r.${kind}`) }))}
      />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <div className="grid gap-1">
          <Label htmlFor="ins-from" className="text-xs text-muted-foreground">
            {t('i.r.from')}
          </Label>
          <Input id="ins-from" type="date" className="w-40" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ins-to" className="text-xs text-muted-foreground">
            {t('i.r.to')}
          </Label>
          <Input id="ins-to" type="date" className="w-40" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </div>
        <Button type="submit" variant="secondary">
          {t('i.r.apply')}
        </Button>
        {bad ? (
          <span role="alert" className="text-xs text-destructive">
            {t('i.r.bad')}
          </span>
        ) : null}
      </form>
    </div>
  );
}
