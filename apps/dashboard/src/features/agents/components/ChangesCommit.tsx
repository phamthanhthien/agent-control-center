import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useCommitChangesMutation, useSuggestCommitMutation } from '@/services/mutations/console/useChangeMutations';
import { useV } from '@/hooks/useT';

/**
 * Footer of the Changes panel: a message box and a button that commits the ticked files. The subject is suggested from the
 * ticked files until the person types their own. A refused message shows what commitlint (or the built-in check) objected to.
 */
export function CommitFooter({
  sessionId,
  paths,
  busy,
  onDone,
}: {
  sessionId: string;
  paths: string[];
  /** The agent is mid-turn: committing waits. */
  busy: boolean;
  onDone: () => void;
}) {
  const v = useV();
  const [message, setMessage] = useState('');
  const edited = useRef(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; errors: string[]; tool: string | null } | null>(null);
  const commitMutation = useCommitChangesMutation();
  const suggest = useSuggestCommitMutation();
  const pending = commitMutation.isPending;
  const key = paths.join('\u0000');

  // Suggest while the message is the machine's own: when the ticked files change and the person has not typed yet.
  useEffect(() => {
    if (edited.current || paths.length === 0) return;
    let live = true;
    suggest.mutate({ sessionId, paths }, { onSuccess: (r) => live && !edited.current && setMessage(r.subject) });
    return () => {
      live = false;
    };
    // `paths` is read through `key`, so a new array with the same files does not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, key]);

  const commit = () =>
    commitMutation.mutate(
      { sessionId, paths, message },
      {
        onSuccess: (done) => {
          const checkedBy = 'checkedBy' in done ? done.checkedBy : undefined;
          const tool = checkedBy ? (checkedBy === 'commitlint' ? 'commitlint' : v('chg_commit_builtin')) : null;
          setResult({ ok: done.ok, text: done.message, errors: 'errors' in done ? (done.errors ?? []) : [], tool });
          if (done.ok) {
            edited.current = false;
            setMessage('');
            onDone();
          }
        },
      }
    );

  return (
    <div className="shrink-0 space-y-2 border-t bg-background p-3" data-changes-commit>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="chg-msg" className="lbl">
          {v('chg_commit_label')}
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={paths.length === 0 || pending}
          onClick={() => {
            edited.current = false;
            suggest.mutate({ sessionId, paths }, { onSuccess: (r) => setMessage(r.subject) });
          }}
        >
          {v('chg_commit_suggest')}
        </Button>
      </div>
      <Textarea
        id="chg-msg"
        rows={2}
        value={message}
        spellCheck={false}
        placeholder={v('chg_commit_ph')}
        onChange={(e) => {
          edited.current = true;
          setMessage(e.target.value);
        }}
        className="mono p-2 text-xs"
      />
      {result && !result.ok ? (
        <div className="space-y-1 text-xs text-destructive" role="alert" data-changes-commit-error>
          <p className="font-medium">{result.text}</p>
          {result.errors.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-4">
              {result.errors.map((line) => (
                <li key={line} className="whitespace-pre-wrap">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
          {result.tool ? <p className="text-muted-foreground">{v('chg_commit_checked_by', { tool: result.tool })}</p> : null}
        </div>
      ) : result ? (
        <p className="text-xs text-muted-foreground" role="status" data-changes-commit-ok>
          {result.text}
        </p>
      ) : null}
      <Button className="w-full justify-center" disabled={paths.length === 0 || !message.trim() || pending || busy} onClick={commit}>
        {paths.length === 0 ? v('chg_commit_none') : v('chg_commit_btn', { n: paths.length })}
      </Button>
    </div>
  );
}
