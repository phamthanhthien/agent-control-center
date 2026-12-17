import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { MorphIcon } from '@/components/common/MorphIcon';
import { Icon } from '@/components/common/Icon';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PromptInput, PromptInputFooter, PromptInputSubmit, PromptInputTextarea, PromptInputTools } from '@/components/ui/prompt-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/hooks/useI18n';
import { cn } from '@/lib/utils';
import type { ComposerState } from '../lib/agent-pick';
import type { AgentRow } from '../lib/agent-rows';
import { keyIntent } from '../lib/composer-keys';
import { formatModelLabel } from '../lib/model-label';
import { AgentSelect } from './AgentSelect';
import { ModelEffortPicker } from './ModelEffortPicker';

export interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  textarea: RefObject<HTMLTextAreaElement | null>;
  state: ComposerState;
  /** True while a turn runs that Stop can end. */
  working: boolean;
  /** False for a session this server does not run: the controls stay but cannot be used. */
  interactive: boolean;
  pending: boolean;
  placeholder: string;
  /** Why the message cannot be sent now, shown inside the box. */
  reason: string | null;
  agents: AgentRow[];
  agent: string;
  onAgent: (id: string) => void;
  /** The agent an `@agent` at the start of the text selects for this message. */
  mention: string | null;
  models: { value: string; name: string }[] | null;
  model: string;
  /** The model of the agent when it offers no choice. */
  fixedModel: string | null;
  onModel: (value: string) => void;
  readOnly: boolean;
  onReadOnly: (on: boolean) => void;
  contextPct: number | null;
}

/** A small ring that fills with the share of the agent's context window that is used. */
function ContextRing({ pct }: { pct: number }) {
  const { t } = useI18n();
  const r = 8;
  const c = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(100, pct));
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex size-7 items-center justify-center" role="img" aria-label={t('v.acp_ctx', { n: shown })} data-context-ring={shown} />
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
      <TooltipContent>{t('v.acp_ctx', { n: shown })}</TooltipContent>
    </Tooltip>
  );
}

/** Grow the text area with its text, up to its CSS max height. */
function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [ref, value]);
}

/**
 * The message box, on the Prompt Input primitives (apps/web `Composer`): a growing text area and an action bar (agent, approval
 * mode and context ring on the left; the Model and Effort pills and Send or Stop on the right). Enter sends, Shift+Enter adds a
 * line, and Enter never sends while an input method composes a word (Vietnamese Telex, Pinyin).
 */
export function Composer(props: ComposerProps) {
  const { t } = useI18n();
  const { textarea, value, state, working, pending } = props;
  const [focused, setFocused] = useState(false);
  const composing = useRef(false);
  const composedAt = useRef(0);
  useAutoGrow(textarea, value);

  const canType = state !== 'off';
  const canSend = state === 'ready' && value.trim().length > 0 && !pending;
  const stopMode = working && props.interactive;
  const modelValue = props.model || props.fixedModel || props.models?.[0]?.value || '';
  const locked = !props.interactive || pending;

  return (
    <div className="shrink-0 border-t bg-background px-4 py-3" data-composer>
      <div className="mx-auto w-full max-w-3xl">
        <PromptInput className={cn(!canType && 'opacity-70')} data-composer-box>
          <label htmlFor="acp-chat" className="sr-only">
            {t('v.acp_message_aria')}
          </label>
          <PromptInputTextarea
            id="acp-chat"
            ref={textarea}
            rows={1}
            value={value}
            disabled={!canType}
            placeholder={props.placeholder}
            data-composer-input
            onChange={(event) => props.onChange(event.target.value)}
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
            <p className="w-full px-3.5 pb-1 text-[11px] text-muted-foreground" role="status" data-composer-reason>
              {props.reason}
            </p>
          ) : null}
          <PromptInputFooter>
            <PromptInputTools>
              <AgentSelect rows={props.agents} value={props.mention ?? props.agent} onChange={props.onAgent} disabled={locked} />
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="compact"
                      disabled={locked}
                      aria-label={t('v.acp_approval_pick')}
                      data-approval-mode={props.readOnly ? 'readonly' : 'ask'}
                      className="gap-1.5 rounded-full px-2 text-[12px] font-normal"
                    />
                  }
                >
                  <MorphIcon n={props.readOnly ? 'eye' : 'shield'} className="size-3.5 opacity-70" />
                  {props.readOnly ? t('v.acp_mode_readonly') : t('v.acp_mode_ask')}
                  <Icon n="chevd" className="size-3.5 opacity-60" />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-72">
                  {(
                    [
                      [false, 'v.acp_mode_ask', 'v.acp_mode_ask_hint'],
                      [true, 'v.acp_mode_readonly', 'v.acp_readonly_hint'],
                    ] as const
                  ).map(([readOnly, label, hint]) => (
                    <DropdownMenuItem key={label} onClick={() => props.onReadOnly(readOnly)} className="items-start">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="font-medium">{t(label)}</span>
                        <span className="text-[11px] whitespace-normal text-muted-foreground">{t(hint)}</span>
                      </span>
                      {props.readOnly === readOnly ? <Icon n="tick" className="mt-0.5 size-4" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {props.contextPct !== null ? <ContextRing pct={props.contextPct} /> : null}
            </PromptInputTools>
            <PromptInputTools className="ml-auto">
              {props.mention ? null : props.models && props.models.length > 1 ? (
                <ModelEffortPicker
                  models={props.models.map((m) => ({ id: m.value, name: m.name }))}
                  value={modelValue}
                  onChange={props.onModel}
                  disabled={locked}
                />
              ) : props.fixedModel ? (
                <span className="max-w-40 truncate px-2 text-[12px] text-muted-foreground" title={props.fixedModel} data-fixed-model>
                  {formatModelLabel(props.fixedModel).name}
                </span>
              ) : null}
              {stopMode ? (
                <PromptInputSubmit
                  status="streaming"
                  aria-label={t('v.acp_cancel_turn')}
                  title={t('v.acp_cancel_turn')}
                  disabled={pending}
                  onClick={props.onStop}
                  data-composer-stop
                />
              ) : (
                <PromptInputSubmit aria-label={t('v.acp_send')} title={t('v.acp_send')} disabled={!canSend} onClick={props.onSend} data-composer-send />
              )}
            </PromptInputTools>
          </PromptInputFooter>
        </PromptInput>
        {focused && canType ? (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground" data-composer-hint>
            {t('v.acp_composer_hint')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
