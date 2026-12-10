'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@acc/ui/components/alert-dialog';
import { AgentBadge } from '@/components/common/agent-badge';
import { Icon } from '@/components/common/icon';
import { CopyRaw } from '@/components/common/copy-raw';
import { Markdown } from '@/components/common/markdown';
import { R } from '@/components/common/redact';
import { StatusBadge, type StatusKind } from '@/components/common/status-badge';
import { Clock } from '@/components/common/sessions-common';
import { stopAgentSession } from '@/features/console/server/actions';
import type { ChildInfo } from '@/features/console/server/children';
import { useV } from '@/lib/i18n/use-i18n';
import type { V4Key } from '@/lib/i18n/v4';

/* The child sessions of a session: a strip with their live status in the header, and a collapsible card for each in the thread.
 * A child is a session of its own, so Open and Reply go to its page, where the composer, the Changes panel and the worktree
 * actions already are. */

type Status = ChildInfo['status'];

const STATUS_KEY: Record<Status, V4Key> = {
  queued: 'ch_st_queued',
  working: 'ch_st_working',
  waiting_permission: 'ch_st_waiting',
  idle: 'ch_st_idle',
  ended: 'ch_st_ended',
  failed: 'ch_st_failed',
};

const STATUS_KIND: Record<Status, StatusKind> = {
  queued: 'disabled',
  working: 'running',
  waiting_permission: 'drift',
  idle: 'synced',
  ended: 'disabled',
  failed: 'error',
};

const dotClass = (status: Status): string =>
  status === 'working'
    ? 'pulse bg-running'
    : status === 'waiting_permission'
      ? 'pulse bg-drift'
      : status === 'failed'
        ? 'bg-error'
        : status === 'idle'
          ? 'bg-synced'
          : 'border border-muted-foreground/50';

const childLink = (id: string, reply = false) => `/console?session=${encodeURIComponent(id)}${reply ? '&reply=1' : ''}`;

/** The live status of every child in one line: a chip each, linking to the child. Nothing when there are none. */
export function ChildrenStrip({ kids }: { kids: ChildInfo[] }) {
  const v = useV();
  if (kids.length === 0) return null;
  return (
    <ul className="mt-1 flex flex-wrap items-center gap-1.5" aria-label={v('ch_strip_aria')} data-children-strip>
      <li className="lbl">
        {v('ch_title')} ({kids.length})
      </li>
      {kids.map((kid) => (
        <li key={kid.id}>
          <Link
            href={childLink(kid.id)}
            className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs hover:bg-accent"
            data-child-chip={kid.id}
            data-child-status={kid.status}
          >
            <span className={`inline-block size-2 shrink-0 rounded-full ${dotClass(kid.status)}`} aria-hidden />
            <span className="font-medium">{kid.label}</span>
            <span className="text-muted-foreground">{v(STATUS_KEY[kid.status])}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function StopChild({ kid, onDone }: { kid: ChildInfo; onDone: () => void }) {
  const v = useV();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  return (
    <>
      <Button size="compact" variant="destructive" disabled={pending} onClick={() => setOpen(true)} data-child-stop={kid.id}>
        <Icon n="stop" />
        {v('ch_stop')}
      </Button>
      {error ? (
        <span className="basis-full text-xs text-destructive" role="alert">
          {error}
        </span>
      ) : null}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{v('ch_stop_title', { agent: kid.label })}</AlertDialogTitle>
            <AlertDialogDescription>{v('ch_stop_body')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {v('ch_stop_cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              data-child-stop-confirm
              onClick={() => {
                setOpen(false);
                setError('');
                start(async () => {
                  const result = await stopAgentSession(kid.id);
                  if (!result.ok) setError(result.message);
                  onDone();
                });
              }}
            >
              {v('ch_stop_ok')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function ChildCard({ kid, onChanged }: { kid: ChildInfo; onChanged: () => void }) {
  const v = useV();
  const finished = kid.status === 'idle' || kid.status === 'failed';
  const mergeable = kid.workspace === 'worktree' && kid.status === 'idle' && kid.files > 0 && kid.worktreeState === 'active' && kid.branch;
  return (
    <li data-child-card={kid.id} data-child-status={kid.status}>
      <Collapsible defaultOpen={finished || kid.status === 'waiting_permission'} className="rounded-lg border">
        <CollapsibleTrigger className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-xs hover:bg-accent/50">
          <Icon n="chev" />
          <AgentBadge agent={kid.agent} />
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
            <R>{kid.title ?? kid.id}</R>
          </span>
          <StatusBadge kind={STATUS_KIND[kid.status]}>{v(STATUS_KEY[kid.status])}</StatusBadge>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Icon n={kid.workspace === 'worktree' ? 'gitbranch' : 'folder'} />
            {kid.workspace === 'worktree' ? v('ch_worktree') : v('ch_shared')}
          </span>
          {kid.readonly ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground" title={v('ch_readonly_note')}>
              <Icon n="eye" />
              {v('ch_readonly')}
            </span>
          ) : null}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="space-y-2 border-t px-3 py-2.5">
            {kid.summary ? (
              <div>
                <p className="lbl mb-1">{v('ch_result')}</p>
                <div data-child-summary>
                  {/* The summary is only the start of the last message, so it is parsed like a half-written reply. */}
                  <Markdown text={kid.summary} streaming={kid.live} />
                  <div className="mt-1 flex justify-end">
                    <CopyRaw text={kid.summary} label={v('ch_copy_raw')} copiedLabel={v('ch_copied')} />
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{v('ch_no_answer')}</p>
            )}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{kid.files > 0 ? v('ch_files', { n: kid.files }) : v('ch_files_none')}</span>
              {kid.branch ? <span className="mono">{kid.branch}</span> : null}
              <Clock iso={kid.lastEventAt} />
            </p>
            {mergeable ? (
              <p className="rounded-md bg-muted px-2.5 py-1.5 text-xs" data-child-merge>
                {v('ch_merge_hint', { branch: kid.branch ?? '' })}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button size="compact" variant="outline" render={<Link href={childLink(kid.id)} />} nativeButton={false} data-child-open={kid.id}>
                <Icon n="ext" />
                {v('ch_open')}
              </Button>
              {kid.live && kid.hosted ? (
                <>
                  <Button size="compact" variant="outline" render={<Link href={childLink(kid.id, true)} />} nativeButton={false} data-child-reply={kid.id}>
                    <Icon n="messages" />
                    {v('ch_reply')}
                  </Button>
                  <StopChild kid={kid} onDone={onChanged} />
                </>
              ) : null}
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}

/** One collapsible card per child, in the thread. Finished ones start open so the answer is in view. */
export function ChildCards({ kids, onChanged }: { kids: ChildInfo[]; onChanged: () => void }) {
  const v = useV();
  if (kids.length === 0) return null;
  return (
    <section className="space-y-2" aria-labelledby="h-children" data-child-cards>
      <div>
        <h3 id="h-children" className="lbl">
          {v('ch_title')}
        </h3>
        <p className="text-xs text-muted-foreground">{v('ch_hint')}</p>
      </div>
      <ul className="space-y-2" aria-label={v('ch_cards_aria')}>
        {kids.map((kid) => (
          <ChildCard key={kid.id} kid={kid} onChanged={onChanged} />
        ))}
      </ul>
    </section>
  );
}

/** The line at the top of a child's own page: whose child it is, with the way back. */
export function ParentLink({ parent, readonly }: { parent: { id: string; title: string | null; label: string } | null; readonly: boolean }) {
  const v = useV();
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-child-of>
      <Icon n="arrow" />
      {parent ? (
        <Link href={childLink(parent.id)} className="text-primary hover:underline" title={v('ch_back')}>
          {parent.title ? v('ch_child_of', { title: parent.title.length > 60 ? `${parent.title.slice(0, 60)}…` : parent.title }) : v('ch_child_of_plain')}
        </Link>
      ) : (
        <span>{v('ch_child_of_plain')}</span>
      )}
      {readonly ? <span title={v('ch_readonly_note')}>· {v('ch_readonly')}</span> : null}
    </p>
  );
}
