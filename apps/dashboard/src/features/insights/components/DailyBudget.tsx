import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLocalSetting } from '@/hooks/useLocalSetting';
import { useI18n } from '@/hooks/useI18n';
import { USAGE_BUDGET_KEY } from '@/lib/usage-range';

/** The optional daily token budget, kept in this browser (same key as apps/web). Empty means no budget. */
export function DailyBudget() {
  const { t } = useI18n();
  const [stored, setStored] = useLocalSetting(USAGE_BUDGET_KEY, '');
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? stored;
  const save = (value: string) => {
    const n = Math.floor(Number(value));
    setStored(Number.isFinite(n) && n > 0 ? String(n) : '');
    setDraft(null);
  };
  return (
    <Card size="flat" className="space-y-2 p-4">
      <h2 className="text-[15px] font-semibold">{t('i.budget')}</h2>
      <p className="text-xs text-muted-foreground">{t('i.budget.hint')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor="ins-budget" className="text-xs text-muted-foreground">
            {t('i.budget.input')}
          </Label>
          <Input
            id="ins-budget"
            type="number"
            min={1}
            step={1000}
            inputMode="numeric"
            className="w-44"
            value={shown}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={(event) => save(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save(event.currentTarget.value);
            }}
          />
        </div>
        {stored ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setStored('');
              setDraft(null);
            }}
          >
            {t('i.budget.clear')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
