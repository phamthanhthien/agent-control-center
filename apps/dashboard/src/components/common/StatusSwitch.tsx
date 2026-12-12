import type { ComponentProps } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

type SwitchProps = ComponentProps<typeof Switch>;

/**
 * One ACC switch control over shadcn `Switch` (replaces legacy `button.sw`).
 * Callers keep action / optimistic / confirm logic outside.
 */
export function StatusSwitch({ className, size = 'default', ...props }: SwitchProps) {
  return <Switch size={size} className={cn(className)} {...props} />;
}
