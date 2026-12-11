'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ThemedToken } from 'shiki/core';
import { Diff, Hunk, parseDiff } from 'react-diff-view';
import 'react-diff-view/style/index.css';
import { Button } from '@acc/ui/components/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@acc/ui/components/trace';
import { cn } from '@acc/ui/lib/utils';
import { Icon } from '@/components/common/icon';
import { CopyRaw } from '@/components/common/copy-raw';
import { Markdown } from '@/components/common/markdown';
import { MorphStateIcon } from '@/components/common/morph-state-icon';
import { usePrefs } from '@/lib/prefs';
import type { ContentFile, TimelineEvent, TimelineTurn } from '@/lib/server/sessions';
import { useS } from '@/components/common/sessions-common';
import { langForPath, looksLikeJson, tokenize, type CodeLang } from '@/lib/highlight';
import { hasAnsi, parseAnsi, stripAnsi } from '@/features/sessions/lib/ansi';

/* PRIVACY: everything rendered here was recorded on this machine, redacted before it was written, and is never sent anywhere. */

const PREVIEW_LINES = 14;

/** With "Redact names" on, content text is replaced by a notice (decision 26/11/2026). */
function useHidden(): boolean {
  const [{ redact }] = usePrefs();
  return redact;
}

/** Plain text, cut to the first lines with a "show more" control. */
export function TextBlock({ text, label, markdown = false, streaming = false }: { text: string; label?: string; markdown?: boolean; streaming?: boolean }) {
  const s = useS();
  const hidden = useHidden();
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => text.split('\n'), [text]);
  // Rendered Markdown is not cut by lines: tables and code blocks scroll inside their own boxes, and a cut could end inside a fence.
  const long = !markdown && lines.length > PREVIEW_LINES;
  if (hidden) return <p className="text-xs text-muted-foreground italic">{s('c.hidden')}</p>;
  const shown = open || !long ? text : lines.slice(0, PREVIEW_LINES).join('\n');
  return (
    <div>
      {label ? <p className="lbl mb-1">{label}</p> : null}
      {markdown ? (
        <Markdown text={shown} streaming={streaming} />
      ) : (
        <pre className="mono max-h-64 scrollbar-thin overflow-auto rounded-md bg-muted/60 p-2.5 text-xs break-words whitespace-pre-wrap">{shown}</pre>
      )}
      {long ? (
        <Button type="button" variant="link" size="xs" className="mt-1 h-auto px-0" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? s('c.less') : s('c.more', { n: lines.length - PREVIEW_LINES })}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Code, a command or tool output in the design-system mono style: long lines wrap, tall text scrolls inside its own box
 * (so it never stretches the timeline) and a button copies the whole text. Hidden while names are redacted.
 */
export function CodeBlock({ text, label, lang = null, terminal = false }: { text: string; label: string; lang?: CodeLang | null; terminal?: boolean }) {
  const s = useS();
  const hidden = useHidden();
  const [copied, setCopied] = useState(false);
  const ansi = terminal && hasAnsi(text);
  const tokens = useTokens(hidden || ansi ? '' : text, lang);
  if (hidden) return <p className="text-xs text-muted-foreground italic">{s('c.hidden')}</p>;
  const copy = () => {
    void navigator.clipboard?.writeText(ansi ? stripAnsi(text) : text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    // Recessed well on the page background: in dark mode --border equals --muted, so a muted fill hid the edges.
    <div className="overflow-hidden rounded-md border border-foreground/15 bg-background">
      <div className="flex items-center justify-between gap-2 border-b border-foreground/10 bg-muted/60 px-2.5 py-1 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
          {terminal ? <Icon n="term" className="size-3.5 text-muted-foreground" /> : null}
          {label}
        </span>
        <Button type="button" variant="ghost" size="xs" onClick={copy} aria-label={`${s('tl.copy')}: ${label}`}>
          <MorphStateIcon off="copy" on="check" state={copied} />
          {copied ? s('tl.copied') : s('tl.copy')}
        </Button>
      </div>
      <pre
        data-lang={tokens ? lang : undefined}
        className="mono max-h-64 scrollbar-thin overflow-auto p-2.5 text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground"
      >
        {ansi ? <AnsiText text={text} /> : tokens ? <Tokens lines={tokens} /> : text}
      </pre>
    </div>
  );
}

/** Tokens for `text` once Shiki has loaded; null until then, when there is no language, or when the text is too big. */
function useTokens(text: string, lang: CodeLang | null): ThemedToken[][] | null {
  const [result, setResult] = useState<{ key: string; lines: ThemedToken[][] | null } | null>(null);
  const key = lang && text ? `${lang}\u0000${text}` : '';
  useEffect(() => {
    if (!key || !lang) return;
    let live = true;
    tokenize(text, lang)
      .then((lines) => live && setResult({ key, lines }))
      .catch(() => live && setResult({ key, lines: null }));
    return () => {
      live = false;
    };
  }, [key, lang, text]);
  return result && result.key === key ? result.lines : null;
}

/** Shiki tokens with both theme colors as CSS variables; globals.css picks one per theme (.acc-shiki). */
function Tokens({ lines }: { lines: ThemedToken[][] }) {
  return (
    <code className="acc-shiki">
      {lines.map((line, i) => (
        <span key={i}>
          {line.map((t, j) => (
            <span key={j} style={t.htmlStyle as React.CSSProperties | undefined}>
              {t.content}
            </span>
          ))}
          {i < lines.length - 1 ? '\n' : null}
        </span>
      ))}
    </code>
  );
}

/** Terminal output with its ANSI colors. */
function AnsiText({ text }: { text: string }) {
  const spans = useMemo(() => parseAnsi(text), [text]);
  return (
    <code>
      {spans.map((sp, i) =>
        sp.className ? (
          <span key={i} className={sp.className}>
            {sp.text}
          </span>
        ) : (
          sp.text
        )
      )}
    </code>
  );
}

/** A section the reader can fold. Closed by default for long things (tool output, thoughts). */
function Fold({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible className="rounded-md border" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex w-full cursor-pointer list-none items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <Icon n="chev" className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        {title}
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 border-t p-2.5">{children}</CollapsibleContent>
    </Collapsible>
  );
}

export function FileDiff({ file, tall = false }: { file: ContentFile; tall?: boolean }) {
  const s = useS();
  const hidden = useHidden();
  const parsed = useMemo(() => {
    if (!file.diff) return [];
    try {
      return parseDiff(file.diff, { nearbySequences: 'zip' });
    } catch {
      return [];
    }
  }, [file.diff]);
  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-2 border-b bg-muted/40 px-2.5 py-1 text-xs">
        <Icon n="pencil" className="text-muted-foreground" />
        <span className="mono truncate">{file.path}</span>
        <span className="mono ml-auto whitespace-nowrap">
          <span className="text-diff-add">+{file.added}</span> <span className="text-diff-del">−{file.removed}</span>
        </span>
      </div>
      {file.redacted ? (
        <p className="px-2.5 py-2 text-xs text-muted-foreground italic">{s('c.secret')}</p>
      ) : hidden ? (
        <p className="px-2.5 py-2 text-xs text-muted-foreground italic">{s('c.hidden')}</p>
      ) : parsed.length === 0 ? (
        <pre className="mono overflow-auto p-2.5 text-xs">{file.diff ?? ''}</pre>
      ) : (
        <div className={cn('acc-diff overflow-auto text-xs', tall ? 'max-h-none' : 'max-h-[28rem]')}>
          {parsed.map((f, i) => (
            <Diff key={`${f.oldRevision}-${i}`} viewType="unified" diffType={f.type} hunks={f.hunks} gutterType="default">
              {(hunks) => hunks.map((hunk) => <Hunk key={hunk.content} hunk={hunk} />)}
            </Diff>
          ))}
        </div>
      )}
    </div>
  );
}

/** Input, output, command and diffs of one tool call. Renders nothing when no content was recorded. */
export function CallContent({ e, programs = [], className, tall = false }: { e: TimelineEvent; programs?: string[]; className?: string; tall?: boolean }) {
  const s = useS();
  const c = e.content;
  if (!c && programs.length === 0) return null;
  // A shell step (or any step with a command) prints terminal output; a read of a known file type gets its grammar.
  const terminal = e.kind === 'shell' || !!c?.command;
  const outputLang = c?.output && !terminal ? (looksLikeJson(c.output) ? 'json' : langForPath(e.path)) : null;
  return (
    <div className={cn('space-y-2', className)}>
      {c?.command ? (
        <CodeBlock text={c.command} label={s('c.command')} lang="shellscript" />
      ) : programs.length > 0 ? (
        <CodeBlock text={programs.join('\n')} label={s('tl.programs')} lang="shellscript" />
      ) : null}
      {c?.input && c.input !== c.command ? <CodeBlock text={c.input} label={s('c.input')} lang={looksLikeJson(c.input) ? 'json' : null} /> : null}
      {c?.output ? <CodeBlock text={c.output} label={s('c.output')} lang={outputLang} terminal={terminal} /> : null}
      {c?.files.map((f) => (
        <FileDiff key={f.path + f.op} file={f} tall={tall} />
      ))}
    </div>
  );
}

/** What was asked and what the agent answered, at the top of a turn. */
export function TurnTexts({ turn }: { turn: TimelineTurn }) {
  const s = useS();
  if (!turn.prompt && !turn.reply && turn.thoughts.length === 0) return null;
  return (
    <div className="space-y-2">
      {turn.prompt ? (
        <div className="rounded-md border border-primary/25 bg-primary/5 p-2.5">
          <TextBlock text={turn.prompt} label={s('c.prompt')} />
        </div>
      ) : null}
      <TurnThoughts turn={turn} />
    </div>
  );
}

/** The Reasoning pattern from Trace: one quiet row that expands into the agent's notes. Nothing when there are none. */
export function TurnThoughts({ turn }: { turn: TimelineTurn }) {
  const s = useS();
  if (turn.thoughts.length === 0) return null;
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine className="text-[13px]">
            <TraceIcon>
              <Icon n="sparkles" />
            </TraceIcon>
            <TraceTitle>{s('c.thought')}</TraceTitle>
            {turn.thoughts.length > 1 ? <TraceDescription>{s('c.thought.n', { n: turn.thoughts.length })}</TraceDescription> : null}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="space-y-2">
          {turn.thoughts.map((t, i) => (
            <TextBlock key={i} text={t} />
          ))}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}

/** The agent's answer as Markdown. `bare` drops the fold around it, for the chat thread where the answer is the message. */
export function TurnReply({ turn, bare = false }: { turn: TimelineTurn; bare?: boolean }) {
  const s = useS();
  const hidden = useHidden();
  if (!turn.reply) return null;
  // A reply the agent still writes sits in `turn.live`; a finished one does not.
  const writing = Object.values(turn.live ?? {}).some((v) => v.kind === 'reply');
  if (bare)
    return (
      <div data-turn-reply>
        <TextBlock text={turn.reply} markdown streaming={writing} />
        {hidden || writing ? null : (
          <div className="mt-1 flex justify-start opacity-70 transition-opacity hover:opacity-100">
            <CopyRaw text={turn.reply} label={s('c.copyraw')} copiedLabel={s('tl.copied')} title={s('c.copyraw.hint')} />
          </div>
        )}
      </div>
    );
  return (
    <Fold title={s('c.reply')} defaultOpen>
      <TextBlock text={turn.reply} markdown streaming={writing} />
      {hidden ? null : (
        <div className="mt-1 flex justify-end">
          <CopyRaw text={turn.reply} label={s('c.copyraw')} copiedLabel={s('tl.copied')} title={s('c.copyraw.hint')} />
        </div>
      )}
    </Fold>
  );
}

/** Everything searchable in a call, lower-cased once. */
export function eventText(e: TimelineEvent): string {
  return [
    e.name,
    e.detail,
    e.path,
    e.content?.command,
    e.content?.input,
    e.content?.output,
    ...(e.content?.files.map((f) => `${f.path} ${f.diff ?? ''}`) ?? []),
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
}

export function turnText(t: TimelineTurn): string {
  return [t.prompt, t.reply, ...t.thoughts].filter(Boolean).join('\n').toLowerCase();
}
