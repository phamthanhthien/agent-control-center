import type { ComponentProps } from 'react';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { InputGroup, InputGroupAddon, InputGroupTextarea } from '@/components/ui/input-group';
import { cn } from '@/lib/utils';

/**
 * The prompt composer, after AI Elements' Prompt Input (apps/web components/ui/prompt-input.tsx), on ACC's InputGroup: one rounded
 * box with the text area on top and a compact action bar along the bottom. A plain group, not a form, so it can sit inside the
 * new-session form; Send is a submit button there and a click handler in the chat.
 */

export function PromptInput({ className, ...props }: ComponentProps<typeof InputGroup>) {
  return (
    <InputGroup
      data-slot="prompt-input"
      className={cn(
        'h-auto flex-col items-stretch rounded-2xl bg-card shadow-xs dark:bg-card',
        'has-[[data-slot=input-group-control]:focus-visible]:ring-ring/30',
        className
      )}
      {...props}
    />
  );
}

export function PromptInputTextarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <InputGroupTextarea
      className={cn(
        'max-h-[40vh] min-h-[44px] w-full overflow-y-auto px-3.5 pt-3 pb-1 text-[13px] leading-relaxed md:text-[13px] dark:bg-transparent',
        className
      )}
      {...props}
    />
  );
}

export function PromptInputFooter({ className, ...props }: ComponentProps<typeof InputGroupAddon>) {
  return (
    <InputGroupAddon align="block-end" data-slot="prompt-input-footer" className={cn('cursor-default justify-between gap-1 px-2 pb-2', className)} {...props} />
  );
}

export function PromptInputTools({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="prompt-input-tools" className={cn('flex min-w-0 items-center gap-1', className)} {...props} />;
}

export type PromptInputStatus = 'ready' | 'streaming';

/** The round Send button: an up arrow while ready, a stop square while a turn runs. */
export function PromptInputSubmit({ status = 'ready', className, children, ...props }: ComponentProps<typeof Button> & { status?: PromptInputStatus }) {
  const streaming = status === 'streaming';
  return (
    <Button
      type="button"
      size="icon"
      variant={streaming ? 'secondary' : 'default'}
      data-slot="prompt-input-submit"
      data-status={status}
      className={cn('size-8 shrink-0 rounded-full', className)}
      {...props}
    >
      {children ?? (streaming ? <Icon n="stop" className="size-3.5 fill-current" /> : <Icon n="arrow" className="size-4 -rotate-90" />)}
    </Button>
  );
}
