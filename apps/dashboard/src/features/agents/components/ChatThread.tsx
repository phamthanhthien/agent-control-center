import { WorkflowGraph, useWorkflow } from '@/features/sessions/components/WorkflowGraph';
import { memo, useMemo, useState } from 'react';
import { MorphIcon } from '@/components/common/MorphIcon';
import { Icon, type IconName } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Message, MessageContent, MessageHeader } from '@/components/ui/message';
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
  useMessageScroller,
} from '@/components/ui/message-scroller';
import { useI18n } from '@/hooks/useI18n';
import { clock, fmtDur } from '@/lib/format';
import { cn } from '@/lib/utils';
import { groupSteps, stepStatus, threadSize, type ThreadStep, type ThreadTurn } from '../lib/thread';
import { AgentBadge } from './AgentBadge';
import { AgentText } from './AgentText';

const KIND_ICON: Record<string, IconName> = { tool: 'wrench', mcp: 'plug', file: 'file', shell: 'term', sub: 'bot', compact: 'layers' };

const STATUS_ICON: Record<ReturnType<typeof stepStatus>, [IconName, string]> = {
  running: ['loader', 'animate-spin text-running'],
  failed: ['x', 'text-error'],
  ok: ['check', 'text-synced'],
  unknown: ['minus', 'text-muted-foreground'],
};

function StepRow({ step }: { step: ThreadStep }) {
  const status = stepStatus(step);
  const [icon, tone] = STATUS_ICON[status];
  const e = step.e;
  const label = step.command ?? e.path ?? e.name;
  return (
    <li className="flex min-w-0 items-center gap-2 rounded px-2 py-1 text-xs hover:bg-accent/60" data-step={e.kind} data-step-status={status}>
      <MorphIcon n={icon} className={cn('size-3.5 shrink-0', tone)} />
      <Icon n={KIND_ICON[e.kind] ?? 'wrench'} className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium">{e.kind === 'file' ? (e.op ?? 'edit') : e.name}</span>
      {label !== e.name ? (
        <span className="mono min-w-0 truncate text-muted-foreground" title={label}>
          <R>{label}</R>
        </span>
      ) : null}
      {e.added !== null || e.removed !== null ? (
        <span className="mono shrink-0">
          <span className="text-synced">+{e.added ?? 0}</span> <span className="text-error">-{e.removed ?? 0}</span>
        </span>
      ) : null}
      {e.ms !== null ? <span className="mono ml-auto shrink-0 text-muted-foreground">{e.ms < 1000 ? `${e.ms}ms` : fmtDur(e.ms)}</span> : null}
    </li>
  );
}

/** One turn as two chat messages: the prompt in a user bubble (the scroll anchor), then the agent's turn at full width. */
const ChatTurn = memo(function ChatTurn({ turn, last, index }: { turn: ThreadTurn; last: boolean; index: number }) {
  const { t } = useI18n();
  const steps = useMemo(() => groupSteps(turn.events), [turn.events]);
  // The steps of the newest turn start open; older turns keep them folded.
  const [open, setOpen] = useState<boolean | null>(null);
  const stepsOpen = open ?? last;
  const live = turn.end === null;
  const dur = turn.end ? Math.max(0, Date.parse(turn.end) - Date.parse(turn.start)) : null;
  return (
    <>
      {turn.prompt ? (
        <MessageScrollerItem scrollAnchor>
          <Message from="user" aria-label={t('s.c.prompt')} data-turn={index + 1}>
            <MessageContent>
              <Bubble>
                <BubbleContent>
                  <R>{turn.prompt}</R>
                </BubbleContent>
              </Bubble>
            </MessageContent>
          </Message>
        </MessageScrollerItem>
      ) : null}
      <MessageScrollerItem>
        <Message from="assistant" aria-label={t('s.c.reply')} data-turn-live={live || undefined}>
          <MessageContent>
            <MessageHeader>
              {turn.agent ? <AgentBadge agent={turn.agent} model={turn.model} /> : null}
              <span className="mono">{clock(turn.start)}</span>
              {dur !== null ? <span className="mono">{fmtDur(dur)}</span> : null}
              {turn.failed ? <span className="text-error">{t('v.acp_st_error')}</span> : null}
            </MessageHeader>
            {turn.thoughts.length > 0 ? (
              <Collapsible className="rounded-lg border border-dashed" data-turn-thoughts>
                <CollapsibleTrigger className="group/th flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground">
                  <Icon n="chev" className="size-3.5 shrink-0 transition-transform group-aria-expanded/th:rotate-90" />
                  <Icon n="sparkles" className="size-3.5 shrink-0" />
                  <span>{t('s.c.thought')}</span>
                  <span className="text-muted-foreground">{t('s.c.thought.n', { n: turn.thoughts.length })}</span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="space-y-2 border-t px-3 py-2 text-muted-foreground">
                    {turn.thoughts.map((text, i) => (
                      <AgentText key={i} text={text} className="text-xs" />
                    ))}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
            {steps.length > 0 ? (
              <Collapsible open={stepsOpen} onOpenChange={setOpen} className="rounded-lg border bg-card/60" data-turn-steps>
                <CollapsibleTrigger className="group/steps flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  <Icon n="chev" className="size-3.5 shrink-0 transition-transform group-aria-expanded/steps:rotate-90" />
                  <Icon n="wrench" className="size-3.5 shrink-0" />
                  <span>{steps.length === 1 ? t('s.tl.step1') : t('s.tl.steps', { n: steps.length })}</span>
                  {live ? <span className="pulse ml-auto inline-block size-2 rounded-full bg-running" aria-hidden /> : null}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul className="space-y-0.5 border-t p-1.5">
                    {steps.map((step) => (
                      <StepRow key={step.e.seq} step={step} />
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            ) : null}
            {turn.reply ? (
              <AgentText text={turn.reply} />
            ) : live ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
                <span className="pulse inline-block size-2 rounded-full bg-running" aria-hidden />
                {t('s.tl.working')}
              </p>
            ) : null}
            {turn.streaming && turn.reply ? <span className="pulse inline-block size-2 rounded-full bg-running" aria-label={t('s.tl.working')} /> : null}
          </MessageContent>
        </Message>
      </MessageScrollerItem>
    </>
  );
});

/** The floating button back to the live edge, with the number of rows that arrived since the reader scrolled up. */
function JumpToLatest({ total }: { total: number }) {
  const { t } = useI18n();
  const { atBottom } = useMessageScroller();
  const [left, setLeft] = useState({ atBottom, total });
  if (left.atBottom !== atBottom) setLeft({ atBottom, total });
  const fresh = atBottom ? 0 : Math.max(0, total - left.total);
  return <MessageScrollerButton aria-label={t('s.tl.latest')}>{fresh > 0 ? t('s.tl.jump', { n: fresh }) : t('s.tl.latest')}</MessageScrollerButton>;
}

/** The Agents page thread: the turns as chat messages in a Message Scroller that follows the live edge while the session runs. */
export function ChatThread({ turns, live, sessionId }: { turns: ThreadTurn[]; live: boolean; sessionId?: string }) {
  const graph = useWorkflow(sessionId);
  const { t } = useI18n();
  return (
    <MessageScrollerProvider autoScroll={live}>
      <MessageScroller data-chat-thread>
        <MessageScrollerViewport aria-label={t('s.tl.title')}>
          <MessageScrollerContent className="mx-auto w-full max-w-3xl px-4 py-4">
            {turns.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">{t('s.tl.nochat')}</p> : null}
            {turns.map((turn, i) => {
              const branch = new Set([sessionId]);
              const nodes = graph?.nodes
                .filter((n) => {
                  if (n.id === sessionId) return true;
                  if (!n.parentId || !branch.has(n.parentId)) return false;
                  if (
                    n.parentId === sessionId &&
                    (!n.startedAt || n.startedAt < turn.start || n.startedAt >= (turns[i + 1]?.start ?? 'Z') || n.kind === 'gate')
                  )
                    return false;
                  branch.add(n.id);
                  return true;
                })
                .map((n) => (n.id === sessionId ? { ...n, parentId: null } : n));
              return (
                <div key={turn.key ?? i}>
                  <ChatTurn key={turn.key ?? `${turn.start}:${i}`} turn={turn} index={i} last={i === turns.length - 1} />
                  {nodes && nodes.length > 1 ? <WorkflowGraph nodes={nodes} /> : null}
                </div>
              );
            })}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <JumpToLatest total={threadSize(turns)} />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}
