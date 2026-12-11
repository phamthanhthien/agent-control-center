'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ShieldCheckIcon, SquareIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@acc/ui/components/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { cn } from '@acc/ui/lib/utils';
import { FormSelect } from '@/components/common/form-select';
import { AgentIcon, AgentSelect, type AgentRow } from './agent-select';
import { useAutoGrow } from './use-auto-grow';
import { keyIntent } from '@/features/console/lib/composer-keys';
import { applyMention, filterMentions, findMention, type MentionItem } from '@/features/console/lib/mentions';
import type { ComposerState } from '@/features/console/lib/agent-pick';
import { listMentionFiles } from '@/features/console/server/actions';
import { useV } from '@/lib/i18n/use-i18n';

export interface ComposerProps {
  sessionId: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
  state: ComposerState;
  /** True while a turn runs that Stop can end. */
  working: boolean;
  /** False for a session this server does not run: the toolbar controls stay but cannot be used. */
  interactive: boolean;
  pending: boolean;
  placeholder: string;
  /** Why the message cannot be sent now, shown inside the card. */
  reason: string | null;
  agents: AgentRow[];
  agent: string;
  onAgent: (id: string) => void;
  /** The agent an `@agent` at the start of the text selects for this message. */
  mention: string | null;
  models: { value: string; name: string }[] | null;
  model: string;
  /** The model of the agent when it has no choice. */
  fixedModel: string | null;
  onModel: (value: string) => void;
  readOnly: boolean;
  onReadOnly: (on: boolean) => void;
  contextPct: number | null;
  files: { path: string }[];
  onReview: () => void;
}

/** A small ring that fills with the share of the agent's context window that is used. */
function ContextRing({ pct }: { pct: number }) {
  const v = useV();
  const r = 8;
  const c = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(100, pct));
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex size-7 items-center justify-center" role="img" aria-label={v('acp_ctx', { n: shown })} data-context-ring={shown} />
        }
      >
        <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-hidden>
          <circle cx="10" cy="10" r={r} fill="none" strokeWidth="2.5" className="stroke-muted" />
          <circle
            cx="10"
            cy="10"
            r={r}
            fill="none"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - shown / 100)}
            className={shown >= 85 ? 'stroke-destructive' : 'stroke-primary'}
          />
        </svg>
      </TooltipTrigger>
      <TooltipContent>{v('acp_ctx', { n: shown })}</TooltipContent>
    </Tooltip>
  );
}

/** Slim bar above the card: how many files the session changed, with a way to see them and Review for the Changes panel. */
function ChangedBar({ files, onReview }: { files: { path: string }[]; onReview: () => void }) {
  const v = useV();
  const [open, setOpen] = useState(false);
  if (files.length === 0) return null;
  return (
    <div className="mb-2 overflow-hidden rounded-lg border bg-muted/40 text-xs" data-changed-bar>
      <div className="flex items-center gap-1 px-2 py-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          aria-expanded={open}
          onClick={() => setOpen((x) => !x)}
        >
          {open ? <ChevronDownIcon className="size-3.5 shrink-0" /> : <ChevronRightIcon className="size-3.5 shrink-0" />}
          <span className="truncate">{v('acp_files_changed', { n: files.length })}</span>
        </button>
        <Button type="button" size="compact" variant="outline" onClick={onReview} data-changed-review>
          {v('acp_review')}
        </Button>
      </div>
      {open ? (
        <ul className="max-h-28 space-y-0.5 overflow-y-auto border-t px-3 py-1.5">
          {files.slice(0, 50).map((f) => (
            <li key={f.path} className="mono truncate text-muted-foreground">
              {f.path}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * The message box, built like the Kiro and Cursor chat inputs: one rounded card with a growing text area, and a toolbar inside it
 * (agent, model, approval mode on the left; context ring and Send or Stop on the right). Enter sends, Shift+Enter adds a line, and
 * Enter never sends while an input method composes a word. `@` opens a menu of agents and files of the session folder.
 */
export function Composer(props: ComposerProps) {
  const v = useV();
  const { textarea, value, state, working, pending } = props;
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [files, setFiles] = useState<string[]>([]);
  const composing = useRef(false);
  const composedAt = useRef(0);

  // Grow with the text up to 40% of the window (the `max-h` of the element), then scroll.
  useAutoGrow(textarea, value);

  const trigger = focused ? findMention(value, caret) : null;
  const triggerKey = trigger ? `${trigger.start}:${trigger.query}` : null;
  const open = Boolean(trigger) && dismissed !== triggerKey;
  const query = trigger?.query ?? '';

  // Files of the session folder for the open `@` menu. Names only; the list is read on the server and cut to 200.
  useEffect(() => {
    if (!open || !props.interactive) return;
    let stale = false;
    const timer = window.setTimeout(() => {
      void listMentionFiles(props.sessionId, query).then((result) => {
        if (!stale) setFiles(result.files);
      });
    }, 120);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [open, query, props.sessionId, props.interactive]);

  const items: MentionItem[] = open
    ? filterMentions(
        [
          ...props.agents
            .filter((a) => a.status !== 'off' && a.status !== 'not_installed')
            .map((a) => ({ kind: 'agent' as const, value: a.id, label: a.label })),
          ...files.map((path) => ({ kind: 'file' as const, value: path, label: path.split('/').pop() ?? path })),
        ],
        query
      )
    : [];
  const index = Math.min(active, Math.max(0, items.length - 1));

  const pick = useCallback(
    (item: MentionItem) => {
      if (!trigger) return;
      if (item.kind === 'agent') {
        props.onAgent(item.value);
        const next = applyMention(value, trigger, '');
        props.onChange(next.text);
        window.setTimeout(() => textarea.current?.setSelectionRange(next.caret, next.caret), 0);
        return;
      }
      const next = applyMention(value, trigger, `@${item.value}`);
      props.onChange(next.text);
      window.setTimeout(() => {
        textarea.current?.focus();
        textarea.current?.setSelectionRange(next.caret, next.caret);
      }, 0);
    },
    // `props` is read for callbacks only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trigger, value, props.onAgent, props.onChange, textarea]
  );

  const canType = state !== 'off';
  const canSend = state === 'ready' && value.trim().length > 0 && !pending;
  const stopMode = working && props.interactive;

  return (
    <div className="shrink-0 border-t bg-background px-4 py-3" data-composer>
      <ChangedBar files={props.files} onReview={props.onReview} />
      <div
        className={cn(
          'relative rounded-2xl border bg-card shadow-xs transition-shadow',
          focused && 'border-ring ring-3 ring-ring/30',
          !canType && 'opacity-70'
        )}
      >
        {open && items.length > 0 ? (
          <ul
            role="listbox"
            aria-label={v('acp_mention_aria')}
            className="absolute right-2 bottom-full left-2 z-20 mb-1 max-h-60 overflow-y-auto rounded-lg border bg-popover p-1 shadow-md"
            data-mention-menu
          >
            {items.map((item, i) => (
              <li
                key={`${item.kind}:${item.value}`}
                role="option"
                aria-selected={i === index}
                className={cn('flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]', i === index && 'bg-accent text-accent-foreground')}
                onMouseDown={(event) => {
                  event.preventDefault();
                  pick(item);
                }}
                onMouseMove={() => setActive(i)}
              >
                {item.kind === 'agent' ? <AgentIcon agent={item.value} /> : <span className="mono w-4 text-center text-muted-foreground">#</span>}
                <span className="min-w-0 flex-1 truncate">{item.kind === 'agent' ? item.label : item.value}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{item.kind === 'agent' ? v('acp_mention_agent') : v('acp_mention_file')}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <label htmlFor="acp-chat" className="sr-only">
          {v('acp_message_aria')}
        </label>
        <textarea
          id="acp-chat"
          ref={textarea}
          rows={1}
          value={value}
          disabled={!canType}
          placeholder={props.placeholder}
          data-slot="composer-input"
          className="block max-h-[40vh] min-h-[44px] w-full resize-none overflow-y-auto bg-transparent px-3.5 pt-3 pb-1 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
          onChange={(event) => {
            props.onChange(event.target.value);
            setCaret(event.target.selectionStart ?? event.target.value.length);
            setActive(0);
            setDismissed(null);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
            composedAt.current = Date.now();
          }}
          onKeyDown={(event) => {
            if (open && items.length > 0 && !composing.current) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
                return;
              }
              if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
                event.preventDefault();
                pick(items[index]!);
                return;
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                setDismissed(triggerKey);
                return;
              }
            }
            const intent = keyIntent(
              {
                key: event.key,
                shiftKey: event.shiftKey,
                metaKey: event.metaKey,
                ctrlKey: event.ctrlKey,
                altKey: event.altKey,
                isComposing: event.nativeEvent.isComposing || composing.current,
                keyCode: event.nativeEvent.keyCode,
              },
              Date.now() - composedAt.current < 40
            );
            if (intent === 'send') {
              event.preventDefault();
              if (canSend) props.onSend();
            }
          }}
        />
        {props.reason ? (
          <p className="px-3.5 pb-1 text-[11px] text-muted-foreground" role="status" data-composer-reason>
            {props.reason}
          </p>
        ) : null}
        <div className="flex items-center gap-1 px-2 pb-2">
          <AgentSelect rows={props.agents} value={props.mention ?? props.agent} onChange={props.onAgent} disabled={!props.interactive || pending} />
          {props.models && props.models.length > 1 && !props.mention ? (
            <FormSelect
              value={props.model || props.fixedModel || props.models[0]!.value}
              onValueChange={props.onModel}
              size="sm"
              disabled={!props.interactive || pending}
              aria-label={v('acp_model_pick')}
              triggerClassName="h-7 w-auto min-w-24 max-w-40 border-0 bg-transparent px-2 text-[12px] shadow-none dark:bg-transparent"
              options={props.models.map((m) => ({ value: m.value, label: m.name }))}
            />
          ) : props.fixedModel && !props.mention ? (
            <span className="mono max-w-32 truncate px-1 text-[11px] text-muted-foreground" title={v('acp_model_pick')}>
              {props.fixedModel}
            </span>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  disabled={!props.interactive || pending}
                  aria-label={v('acp_approval_pick')}
                  data-approval-mode={props.readOnly ? 'readonly' : 'ask'}
                  className="gap-1.5 px-2 text-[12px]"
                />
              }
            >
              <ShieldCheckIcon className="size-3.5 opacity-70" />
              {props.readOnly ? v('acp_mode_readonly') : v('acp_mode_ask')}
              <ChevronDownIcon className="size-3.5 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="w-72">
              {(
                [
                  [false, 'acp_mode_ask', 'acp_mode_ask_hint'],
                  [true, 'acp_mode_readonly', 'acp_readonly_hint'],
                ] as const
              ).map(([readOnly, label, hint]) => (
                <DropdownMenuItem key={label} onClick={() => props.onReadOnly(readOnly)} className="items-start">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">{v(label)}</span>
                    <span className="text-[11px] whitespace-normal text-muted-foreground">{v(hint)}</span>
                  </span>
                  {props.readOnly === readOnly ? <CheckIcon className="mt-0.5 size-4" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <span className="flex-1" />
          {props.contextPct !== null ? <ContextRing pct={props.contextPct} /> : null}
          {stopMode ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              className="size-8 rounded-full"
              aria-label={v('acp_cancel_turn')}
              title={v('acp_cancel_turn')}
              disabled={pending}
              onClick={props.onStop}
              data-composer-stop
            >
              <SquareIcon className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              className="size-8 rounded-full"
              aria-label={v('acp_send')}
              title={v('acp_send')}
              disabled={!canSend}
              onClick={props.onSend}
              data-composer-send
            >
              <ArrowUpIcon className="size-4" />
            </Button>
          )}
        </div>
      </div>
      {focused && canType ? (
        <p className="mt-1.5 px-1 text-[11px] text-muted-foreground" data-composer-hint>
          {v('acp_composer_hint')}
        </p>
      ) : null}
    </div>
  );
}
