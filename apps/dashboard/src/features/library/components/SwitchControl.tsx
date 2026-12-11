import type { SwitchChoice } from '@acc/server-client/browser';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import { SWITCH_CHOICES } from '../lib/switch-state';

/** On, Off or Inherit for one rule or skill. A locked one cannot be changed. */
export function SwitchControl({
  value,
  stored,
  onChange,
  disabled,
  label,
}: {
  value: SwitchChoice;
  /** The saved choice; a different `value` is a staged change and is marked. */
  stored: SwitchChoice;
  onChange: (value: SwitchChoice) => void;
  disabled?: boolean;
  label: string;
}) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('inline-flex overflow-hidden rounded-md border text-xs', value !== stored && 'border-primary ring-1 ring-primary/40')}
    >
      {SWITCH_CHOICES.map((choice) => (
        <button
          key={choice}
          type="button"
          disabled={disabled}
          aria-pressed={value === choice}
          onClick={() => onChange(choice)}
          className={cn(
            'px-2.5 py-1 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
            value === choice ? 'bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:bg-muted'
          )}
        >
          {t(`d.lib.choice.${choice}` as MessageKey)}
        </button>
      ))}
    </div>
  );
}
