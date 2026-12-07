'use client';

import type * as React from 'react';
import { Tooltip as TooltipPrimitive } from '@animate-ui/react/primitives/base-ui/tooltip';
import { cn } from 'cn';

function TooltipProvider({ delay = 0, ...props }: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delay={delay} {...props} />;
}

function Tooltip({ ...props }: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

function TooltipTrigger({ ...props }: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  side = 'top',
  sideOffset = 6,
  align = 'center',
  alignOffset = 0,
  children,
  ...props
}: TooltipPrimitive.Popup.Props & Pick<TooltipPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner align={align} alignOffset={alignOffset} side={side} sideOffset={sideOffset} className="isolate z-50">
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            'z-50 w-max max-w-[20rem] rounded-md border border-border bg-popover px-2.5 py-1.5 text-left text-xs leading-[1.45] font-normal text-popover-foreground shadow-[0_4px_14px_rgb(0_0_0/.25)] [&_b]:font-semibold [&_code]:font-mono [&_code]:text-[11px]',
            className
          )}
          {...props}
        >
          {children}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

/**
 * The tooltip of a collapsed navigation item (the sidebar and the sub-navigation share it): opens to the right,
 * centred on the item, with the provider's delay. `hidden` turns it off while the navigation shows its labels.
 */
function NavTooltipContent({ side = 'right', align = 'center', ...props }: React.ComponentProps<typeof TooltipContent>) {
  return <TooltipContent side={side} align={align} {...props} />;
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider, NavTooltipContent };
