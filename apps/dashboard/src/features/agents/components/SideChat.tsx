import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AcpAgentOption, SideChatItem } from '@acc/server-client/browser';
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { FormSelect } from '@/components/common/FormSelect';
import { Icon } from '@/components/common/Icon';
import { CopyRaw } from '@/components/common/CopyRaw';
import { Markdown } from '@/components/common/Markdown';
import { R } from '@/components/common/Redact';
import { Clock } from '@/components/common/SessionsCommon';
import { acpLive } from '@/services/live/acp-live-client';
import { useAskSideMutation, useDeleteSideMutation } from '@/services/mutations/console/useSideMutations';
import { consoleKeys } from '@/services/queries/console/useChildrenQuery';
import { useSideChatsQuery, useSideThreadQuery } from '@/services/queries/console/useSideChatQueries';
import { useV } from '@/hooks/useT';

/** What the side chat reads from the page: the session it sits next to, and the agents the person can pick. */
export interface SideChatProps {
  parentId: string;
  /** Adapter target of the main session's agent (`claude-code`), to pick the same agent by default. */
  parentTarget: string;
  agents: AcpAgentOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Copy an answer into the composer of the main session. */
  onInsert: (text: string) => void;
}

function Message({ role, text, onInsert, streaming = false }: { role: 'user' | 'agent'; text: string; onInsert?: () => void; streaming?: boolean }) {
  const v = useV();
  const mine = role === 'user';
  return (
    <li className={`flex flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`} data-side-message={role}>
      <div
        className={`max-w-[92%] min-w-0 rounded-lg border px-3 py-2 text-[13px] ${mine ? 'border-primary/30 bg-primary/10 whitespace-pre-wrap' : 'bg-muted/50'}`}
      >
        {mine ? <R>{text}</R> : <Markdown text={text} streaming={streaming} />}
      </div>
      {mine ? null : <CopyRaw text={text} label={v('sc_copy_raw')} copiedLabel={v('sc_copied')} />}
      {onInsert ? (
        <Button size="compact" variant="ghost" title={v('sc_insert_hint')} onClick={onInsert} data-side-insert>
          <Icon n="copy" />
          {v('sc_insert')}
        </Button>
      ) : null}
    </li>
  );
}

function Earlier({
  chats,
  current,
  onOpen,
  onDelete,
}: {
  chats: SideChatItem[];
  current: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const v = useV();
  const [target, setTarget] = useState<string | null>(null);
  if (chats.length === 0) return null;
  return (
    <>
      <Collapsible className="shrink-0 border-t px-4 py-2" data-side-earlier>
        <CollapsibleTrigger className="flex w-full items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
          <Icon n="chev" />
          {v('sc_earlier', { n: chats.length })}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto" aria-label={v('sc_list_aria')}>
            {chats.map((chat) => (
              <li
                key={chat.id}
                className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs"
                aria-current={chat.id === current ? 'true' : undefined}
              >
                <span className="min-w-0 flex-1 truncate">
                  <R>{chat.title ?? v('sc_untitled')}</R>
                </span>
                <span className="shrink-0 text-muted-foreground">{chat.agent}</span>
                <span className="shrink-0 text-muted-foreground">
                  <Clock iso={chat.lastEventAt} />
                </span>
                <Button size="compact" variant="outline" disabled={chat.id === current} onClick={() => onOpen(chat.id)}>
                  {v('sc_open_chat')}
                </Button>
                <Button size="compact" variant="ghost" onClick={() => setTarget(chat.id)} data-side-delete>
                  <Icon n="trash" />
                  <span className="sr-only">{v('sc_delete')}</span>
                </Button>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>
      <AlertDialog open={target !== null} onOpenChange={(next) => !next && setTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{v('sc_delete_title')}</AlertDialogTitle>
            <AlertDialogDescription>{v('sc_delete_body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>
              {v('sc_cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (target) onDelete(target);
                setTarget(null);
              }}
              data-side-delete-confirm
            >
              {v('sc_delete_ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * The side chat (render it with `key={parentId}` so each session starts with a clean drawer): a drawer with its own short thread next to the main session. The agent is read-only and runs in the same folder
 * (see askSideChat). Answers can be copied into the composer of the main session.
 */
export function SideChat({ parentId, parentTarget, agents, open, onOpenChange, onInsert }: SideChatProps) {
  const v = useV();
  const queryClient = useQueryClient();
  const usable = agents.filter((agent) => !agent.problem);
  const fallback = (usable.find((agent) => agent.target === parentTarget) ?? usable[0])?.id ?? '';
  const [picked, setPicked] = useState<string | null>(null);
  const [sideId, setSideId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [waiting, setWaiting] = useState<{ text: string; base: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const agent = picked && usable.some((item) => item.id === picked) ? picked : fallback;

  const list = useSideChatsQuery(parentId, open);
  const chats = list.data?.chats ?? [];
  const [working, setWorking] = useState(false);
  const threadQuery = useSideThreadQuery(sideId, open && working);
  const thread = threadQuery.data ?? null;
  const ask = useAskSideMutation();
  const drop = useDeleteSideMutation();
  const pending = ask.isPending || drop.isPending;
  const refreshList = useCallback(() => void queryClient.invalidateQueries({ queryKey: consoleKeys.sideChats(parentId) }), [queryClient, parentId]);

  // The host state of the side chat comes over the shared ACP stream; the text is read again whenever it moves.
  useEffect(() => {
    if (!open || !sideId) return;
    return acpLive.subscribe({
      session: sideId,
      state: () => {
        void queryClient.invalidateQueries({ queryKey: consoleKeys.side(sideId) });
        refreshList();
      },
    });
  }, [open, sideId, queryClient, refreshList]);

  // The waiting line goes away once the thread holds more messages than it did when the question was sent.
  const messages = thread && thread.id === sideId ? thread.messages : [];
  const isWorking = Boolean(waiting && messages.length <= waiting.base) || thread?.working === true;
  useEffect(() => setWorking(isWorking), [isWorking]);
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length, waiting, isWorking]);

  const send = () => {
    const value = text.trim();
    if (!value || isWorking || pending || !agent) return;
    setNote('');
    ask.mutate(
      { parentId, ...(sideId ? { sideId } : { agent }), text: value },
      {
        onSuccess: (result) => {
          if (!result.ok || !('sideId' in result) || !result.sideId) {
            setNote(result.message);
            return;
          }
          setText('');
          setWaiting({ text: value, base: messages.length });
          setSideId(result.sideId);
          refreshList();
          void queryClient.invalidateQueries({ queryKey: consoleKeys.side(result.sideId) });
        },
      }
    );
  };

  const reset = () => {
    setSideId(null);
    setWaiting(null);
    setNote('');
  };

  const remove = (id: string) => {
    drop.mutate(id, {
      onSuccess: (result) => {
        if (!result.ok) setNote(result.message);
        if (id === sideId) reset();
        refreshList();
      },
    });
  };

  const fixedAgent = thread?.agent ?? chats.find((chat) => chat.id === sideId)?.agent ?? '';
  const closed = Boolean(sideId) && thread !== null && thread.hostState === null && !isWorking;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 sm:max-w-md" data-side-chat aria-label={v('sc_title')}>
        <SheetHeader className="border-b pr-12">
          <SheetTitle>{v('sc_title')}</SheetTitle>
          <SheetDescription>{v('sc_intro')}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap items-end gap-2 border-b px-4 py-2.5">
          {sideId ? (
            <>
              <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{v('sc_agent_fixed', { agent: fixedAgent })}</p>
              <Button size="compact" variant="outline" onClick={reset} data-side-new>
                <Icon n="plus" />
                {v('sc_new')}
              </Button>
            </>
          ) : usable.length === 0 ? (
            <p className="text-xs text-muted-foreground">{v('sc_no_agent')}</p>
          ) : (
            <div className="min-w-0 flex-1">
              <Label htmlFor="side-agent" className="lbl mb-1 block">
                {v('sc_agent')}
              </Label>
              <FormSelect
                id="side-agent"
                value={agent}
                triggerClassName="w-full"
                onValueChange={setPicked}
                options={usable.map((item) => ({ value: item.id, label: item.label }))}
              />
            </div>
          )}
        </div>
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-3" data-side-thread>
          {messages.length === 0 && !waiting ? (
            <p className="text-[13px] text-muted-foreground">{v('sc_empty')}</p>
          ) : (
            <ul className="space-y-3" aria-label={v('sc_thread_aria')} aria-live="polite">
              {messages.map((message, index) => (
                <Message
                  key={`${message.ts}-${index}`}
                  role={message.role}
                  text={message.text}
                  streaming={isWorking && index === messages.length - 1}
                  {...(message.role === 'agent' ? { onInsert: () => onInsert(message.text) } : {})}
                />
              ))}
              {waiting && messages.length <= waiting.base ? <Message role="user" text={waiting.text} /> : null}
              {isWorking ? (
                <li className="flex items-center gap-2 text-xs text-muted-foreground" data-side-working>
                  <Icon n="loader" className="animate-spin" />
                  {v('sc_working')}
                </li>
              ) : null}
            </ul>
          )}
          {thread?.failed && !isWorking ? (
            <p className="mt-3 text-xs text-destructive" role="alert">
              {v('sc_failed')}
            </p>
          ) : null}
          {closed ? <p className="mt-3 text-xs text-muted-foreground">{v('sc_closed_hint')}</p> : null}
        </div>
        <Earlier
          chats={chats}
          current={sideId}
          onOpen={(id) => {
            setWaiting(null);
            setNote('');
            setSideId(id);
          }}
          onDelete={remove}
        />
        <div className="shrink-0 border-t bg-background px-4 py-3">
          {note ? (
            <p className="mb-2 text-xs whitespace-pre-wrap text-destructive" role="alert">
              {note}
            </p>
          ) : null}
          <Label htmlFor="side-chat-input" className="sr-only">
            {v('sc_message_aria')}
          </Label>
          <div className="flex items-end gap-2">
            <Textarea
              id="side-chat-input"
              rows={2}
              value={text}
              disabled={usable.length === 0}
              placeholder={v('sc_ph')}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  send();
                }
              }}
              className="p-2.5 text-[13px]"
            />
            <Button disabled={pending || isWorking || !text.trim() || !agent} onClick={send} data-side-send>
              {v('sc_send')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
