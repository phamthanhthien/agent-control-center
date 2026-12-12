import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/**
 * One turn of a chat, after AI Elements' Message (apps/web components/ui/message.tsx). A user message sits on the right and keeps
 * to its bubble; an assistant turn takes the full width, so tool calls, approval cards, reasoning and code have room.
 */

export type MessageFrom = 'user' | 'assistant';

export function Message({ from, className, ...props }: ComponentProps<'div'> & { from: MessageFrom }) {
  return (
    <div
      data-slot="message"
      data-from={from}
      className={cn('group/message flex w-full min-w-0', from === 'user' ? 'justify-end pl-10' : 'justify-start', className)}
      {...props}
    />
  );
}

export function MessageContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="message-content"
      className={cn(
        'flex min-w-0 flex-col gap-2 text-[13px] leading-relaxed',
        'group-data-[from=user]/message:max-w-[85%] group-data-[from=user]/message:items-end',
        'group-data-[from=assistant]/message:w-full',
        className
      )}
      {...props}
    />
  );
}

/** A quiet line above an assistant turn: agent, time, duration. */
export function MessageHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="message-header" className={cn('flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground', className)} {...props} />;
}
