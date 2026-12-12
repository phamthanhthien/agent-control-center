import { useMemo } from 'react';
import { EffortSelector, ModelSelector, type SelectorOption } from '@/components/ui/model-selector';
import { useI18n } from '@/hooks/useI18n';
import { effortLabel, effortOf, familyOf, groupModels, pickVariant, type ModelInput } from '../lib/model-effort';

/** The Model and Effort pills of the composer bar for one agent's model ids. `value` and `onChange` are exact ids. */
export function ModelEffortPicker({
  models,
  value,
  onChange,
  defaultLabel,
  disabled,
}: {
  models: readonly (string | ModelInput)[];
  value: string;
  onChange: (id: string) => void;
  /** With a label, the menu starts with "the agent's default" (value ''), as in the new-session form. */
  defaultLabel?: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const families = useMemo(() => groupModels(models), [models]);
  const family = familyOf(families, value);
  const effort = effortOf(families, value);
  const modelOptions: SelectorOption[] = [
    ...(defaultLabel !== undefined ? [{ value: '', label: defaultLabel }] : []),
    ...families.map((f) => ({ value: f.key, label: f.name, tags: f.tags, title: f.variants.map((x) => x.id).join('\n') })),
  ];
  if (modelOptions.length === 0) return null;
  return (
    <>
      <ModelSelector
        label={t('v.acp_model_pick')}
        value={family?.key ?? (defaultLabel !== undefined ? '' : (families[0]?.key ?? ''))}
        options={modelOptions}
        disabled={disabled}
        onValueChange={(key) => {
          if (key === '') return onChange('');
          const next = families.find((f) => f.key === key);
          if (next) onChange(pickVariant(next, effort));
        }}
      />
      {family && family.variants.length > 1 ? (
        <EffortSelector
          label={t('v.acp_effort_pick')}
          prefix={t('v.acp_effort')}
          value={value}
          disabled={disabled}
          options={family.variants.map((x) => ({ value: x.id, label: x.effort === null ? t('d.acp.effort_auto') : effortLabel(x.effort), title: x.id }))}
          onValueChange={onChange}
        />
      ) : null}
    </>
  );
}
