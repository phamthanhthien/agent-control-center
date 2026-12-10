'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import { Label } from '@acc/ui/components/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@acc/ui/components/sheet';
import { Textarea } from '@acc/ui/components/textarea';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { CopyRaw } from '@/components/common/copy-raw';
import { Markdown } from '@/components/common/markdown';
import { R } from '@/components/common/redact';
import { Clock } from '@/components/common/sessions-common';
import type { AgentOption } from '@/features/console/server/agents';
import type { SideChatItem, SideThread } from '@/features/console/server/side';
import { askSideChat, deleteSideChat, loadSideChat, loadSideChats } from '@/features/console/server/side-actions';
import { subscribeAcp } from '@/lib/acp-live-client';
import { useV } from '@/lib/i18n/use-i18n';

const POLL_MS = 1000;

/** What the side chat reads from the page: the session it sits next to, and the agents the person can pick. */
export interface SideChatProps {
  parentId: string;
  /** Adapter target of the main session's agent (`claude-code`), to pick the same agent by default. */
  parentTarget: string;
  agents: AgentOption[];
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
  const usable = agents.filter((agent) => !agent.problem);
  const fallback = (usable.find((agent) => agent.target === parentTarget) ?? usable[0])?.id ?? '';
  const [picked, setPicked] = useState<string | null>(null);
  const [sideId, setSideId] = useState<string | null>(null);
  const [thread, setThread] = useState<SideThread | null>(null);
  const [chats, setChats] = useState<SideChatItem[]>([]);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [waiting, setWaiting] = useState<{ text: string; base: number } | null>(null);
  const [pending, start] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const agent = picked && usable.some((item) => item.id === picked) ? picked : fallback;

  const refreshList = useCallback(() => {
    void loadSideChats(parentId).then(
      (list) => setChats(list.chats),
      () => undefined
    );
  }, [parentId]);

  const refreshThread = useCallback(
    (id: string) => {
      void loadSideChat(id).then(
        (next) => {
          if (!next) return;
          setThread((old) => (old && old.id === id && JSON.stringify(old) === JSON.stringify(next) ? old : next));
          setWaiting((old) => (old && next.messages.length > old.base ? null : old));
        },
        () => undefined
      );
    },
    [setThread, setWaiting]
  );

  useEffect(() => {
    if (open) refreshList();
  }, [open, refreshList]);

  // The host state of the side chat comes over the shared ACP stream; the text is read again whenever it moves.
  useEffect(() => {
    if (!open || !sideId) return;
    refreshThread(sideId);
    return subscribeAcp({
      session: sideId,
      state: () => {
        refreshThread(sideId);
        refreshList();
      },
    });
  }, [open, sideId, refreshThread, refreshList]);

  const working = Boolean(waiting) || thread?.working === true;
  // Partial answers are not part of the stream state, so while the agent works the text is read once a second.
  useEffect(() => {
    if (!open || !sideId || !working) return;
    const timer = setInterval(() => refreshThread(sideId), POLL_MS);
    return () => clearInterval(timer);
  }, [open, sideId, working, refreshThread]);

  const messages = thread && thread.id === sideId ? thread.messages : [];
  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages.length, waiting, working]);

  const send = () => {
    const value = text.trim();
    if (!value || working || pending || !agent) return;
    setNote('');
    start(async () => {
      const result = await askSideChat({ parentId, ...(sideId ? { sideId } : { agent }), text: value });
      if (!result.ok || !result.sideId) {
        setNote(result.message);
        return;
      }
      setText('');
      setWaiting({ text: value, base: messages.length });
      setSideId(result.sideId);
      refreshList();
      refreshThread(result.sideId);
    });
  };

  const remove = (id: string) => {
    start(async () => {
      const result = await deleteSideChat(id);
      if (!result.ok) setNote(result.message);
      if (id === sideId) {
        setSideId(null);
        setThread(null);
        setWaiting(null);
      }
      refreshList();
    });
  };

  const fixedAgent = thread?.agent ?? chats.find((chat) => chat.id === sideId)?.agent ?? '';
  const closed = Boolean(sideId) && thread !== null && thread.hostState === null && !working;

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
              <Button
                size="compact"
                variant="outline"
                onClick={() => {
                  setSideId(null);
                  setThread(null);
                  setWaiting(null);
                  setNote('');
                }}
                data-side-new
              >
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
                  streaming={working && index === messages.length - 1}
                  {...(message.role === 'agent' ? { onInsert: () => onInsert(message.text) } : {})}
                />
              ))}
              {waiting && messages.length <= waiting.base ? <Message role="user" text={waiting.text} /> : null}
              {working ? (
                <li className="flex items-center gap-2 text-xs text-muted-foreground" data-side-working>
                  <Icon n="loader" className="animate-spin" />
                  {v('sc_working')}
                </li>
              ) : null}
            </ul>
          )}
          {thread?.failed && !working ? (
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
            setThread(null);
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
            <Button disabled={pending || working || !text.trim() || !agent} onClick={send} data-side-send>
              {v('sc_send')}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
