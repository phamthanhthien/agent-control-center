import { useState, type ReactNode } from 'react';
import type { HomeAddPreview, HomePullPreview, HomeView } from '@acc/server-client/browser';
import { CommandEcho, WriteFailure } from '@/components/common/CommandEcho';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/hooks/useI18n';
import { useHomeAddMutation, useHomeAddPreviewMutation, useHomePullMutation, useHomeRemoveMutation } from '@/services/mutations/homes/useHomeMutations';
import { clip, holdsOf, homeCommand } from '../lib/homes';

/*
 * The three confirm dialogs of Settings > Homes (docs/design/home-repo.md 7.1): nothing is added, pulled or removed
 * before the person has seen what it would do. Each dialog is mounted only while it is open, so it starts clean.
 */

const MAX_COMMITS = 20;
const MAX_STAT_LINES = 40;

function Lines({ lines, more }: { lines: string[]; more: number }) {
  const { t } = useI18n();
  return (
    <pre className="mono max-h-48 overflow-auto rounded-md border bg-muted/50 px-3 py-2 text-xs whitespace-pre-wrap">
      {lines.join('\n')}
      {more > 0 ? `\n${t('v.hm_more', { n: more })}` : ''}
    </pre>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </>
  );
}

/** What adding the home would do, as `acc home add` prints it before it asks. */
function AddPreview({ preview }: { preview: HomeAddPreview }) {
  const { t } = useI18n();
  const holds = holdsOf(preview.counts);
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-[13px]">
        <Fact label={t('v.hm_home')}>
          <span className="mono">{preview.id}</span>
          {preview.title ? <span className="text-muted-foreground"> · {preview.title}</span> : null}
        </Fact>
        <Fact label={t('v.hm_prev_where')}>
          {preview.source === 'remote' ? (
            <>
              <span className="mono">
                <R>{preview.url ?? ''}</R>
              </span>
              <span className="text-muted-foreground"> · {t('v.hm_prev_cloned', { ref: preview.ref ?? 'HEAD', sha: preview.sha?.slice(0, 7) ?? '' })}</span>
            </>
          ) : (
            <>
              <span className="mono">
                <R>{preview.dir}</R>
              </span>
              <span className="text-muted-foreground"> · {t('v.hm_local')}</span>
            </>
          )}
        </Fact>
        <Fact label={t('v.hm_holds')}>
          {holds.length === 0 ? t('v.hm_holds_none') : holds.map((item) => `${item.count} ${t(item.label)}`).join(', ')}
          {preview.counts.memory > 0 ? <span className="block text-xs text-muted-foreground">{t('v.hm_prev_memory')}</span> : null}
        </Fact>
        <Fact label={t('v.hm_prev_always')}>
          {preview.alwaysApply.length > 0 ? <span className="mono">{preview.alwaysApply.join(', ')}</span> : t('v.hm_prev_always_none')}
        </Fact>
      </dl>
      {preview.warnings.length > 0 ? (
        <ul className="space-y-1 text-xs text-drift">
          {preview.warnings.map((warning) => (
            <li key={warning}>
              <Icon n="alert" className="mr-1 inline size-3.5" />
              {warning}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="rounded-md border bg-muted/50 px-3 py-2 text-[13px]">{t('v.hm_prev_trust')}</p>
    </div>
  );
}

/** Add a home: the source first, then what it holds, then the question. */
export function AddHomeDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-3 overflow-y-auto sm:max-w-xl">
        <AddBody onClose={() => onOpenChange(false)} onDone={onDone} />
      </DialogContent>
    </Dialog>
  );
}

function AddBody({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useI18n();
  const [source, setSource] = useState('');
  const [ref, setRef] = useState('');
  const preview = useHomeAddPreviewMutation();
  const add = useHomeAddMutation();
  const input = { source: source.trim(), ...(ref.trim() ? { ref: ref.trim() } : {}) };
  const edit = (change: () => void) => {
    change();
    preview.reset();
    add.reset();
  };
  const reviewed = preview.data;
  const busy = preview.isPending || add.isPending;
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!input.source || busy) return;
        if (!reviewed) preview.mutate(input);
        else
          add.mutate(
            { ...input, ...(reviewed.sha ? { sha: reviewed.sha } : {}) },
            {
              onSuccess: (done) => {
                onDone([t('v.hm_done_added', { id: done.id }), ...done.notes].join(' '));
                onClose();
              },
            }
          );
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('v.hm_add_title')}</DialogTitle>
        <DialogDescription>{t('v.hm_add_sub')}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="home-source">{t('v.hm_add_source')}</Label>
        <Input
          id="home-source"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={t('v.hm_add_ph')}
          value={source}
          onChange={(event) => edit(() => setSource(event.target.value))}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="home-ref">{t('v.hm_add_ref')}</Label>
        <Input
          id="home-ref"
          autoComplete="off"
          spellCheck={false}
          placeholder="main"
          value={ref}
          onChange={(event) => edit(() => setRef(event.target.value))}
        />
      </div>
      {preview.isError ? <WriteFailure error={preview.error} /> : null}
      {add.isError ? <WriteFailure error={add.error} /> : null}
      {reviewed ? <AddPreview preview={reviewed} /> : null}
      <CommandEcho command={homeCommand('add', input)} />
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('v.hm_cancel')}
        </Button>
        <Button type="submit" disabled={!input.source || busy}>
          {preview.isPending ? t('v.hm_add_checking') : add.isPending ? t('v.hm_adding') : reviewed ? t('v.hm_add_confirm') : t('v.hm_add_review')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The new commits and changed files of a pull the page already checked, and the question. */
export function PullHomeDialog({
  home,
  check,
  onClose,
  onDone,
}: {
  home: HomeView | null;
  check: HomePullPreview | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  return (
    <Dialog open={home !== null && check !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] gap-3 overflow-y-auto sm:max-w-xl">
        {home && check ? <PullBody key={`${home.id}:${check.to}`} home={home} check={check} onClose={onClose} onDone={onDone} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function PullBody({ home, check, onClose, onDone }: { home: HomeView; check: HomePullPreview; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useI18n();
  const pull = useHomePullMutation();
  const commits = clip(check.commits, MAX_COMMITS);
  const stat = clip(check.stat, MAX_STAT_LINES);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('v.hm_pull_title', { id: home.id })}</DialogTitle>
        <DialogDescription>
          <span className="mono">{check.from.slice(0, 7)}</span> → <span className="mono">{check.to.slice(0, 7)}</span>
        </DialogDescription>
      </DialogHeader>
      {check.state === 'current' ? <p className="text-[13px]">{t('v.hm_pull_none')}</p> : null}
      {check.state === 'blocked' ? (
        <p role="alert" className="rounded-md border border-drift/40 bg-drift/10 px-3 py-2 text-[13px]">
          {t('v.hm_pull_left_alone', { reason: check.reason ?? '' })}
        </p>
      ) : null}
      {commits.shown.length > 0 ? (
        <div>
          <p className="lbl mb-1">{t('v.hm_pull_commits', { n: check.commits.length })}</p>
          <Lines lines={commits.shown} more={commits.more} />
        </div>
      ) : null}
      {stat.shown.length > 0 ? (
        <div>
          <p className="lbl mb-1">{t('v.hm_pull_files')}</p>
          <Lines lines={stat.shown} more={stat.more} />
        </div>
      ) : null}
      {check.state === 'ready' ? <p className="rounded-md border bg-muted/50 px-3 py-2 text-[13px]">{t('v.hm_prev_trust')}</p> : null}
      {pull.isError ? <WriteFailure error={pull.error} /> : null}
      <CommandEcho command={homeCommand('pull', { id: home.id })} />
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {check.state === 'ready' ? t('v.hm_cancel') : t('v.hm_close')}
        </Button>
        {check.state === 'ready' ? (
          <Button
            type="button"
            disabled={pull.isPending}
            onClick={() =>
              pull.mutate(
                { id: home.id, to: check.to },
                {
                  onSuccess: (done) => {
                    onDone([t('v.hm_done_pulled', { id: home.id, sha: done.sha.slice(0, 7) }), ...done.warnings, ...done.notes].join(' '));
                    onClose();
                  },
                }
              )
            }
          >
            {pull.isPending ? t('v.hm_pulling') : t('v.hm_pull_apply')}
          </Button>
        ) : null}
      </DialogFooter>
    </>
  );
}

/** Forget a home. The clone is deleted only when the person ticks the box, and a local folder never is. */
export function RemoveHomeDialog({ home, onClose, onDone }: { home: HomeView | null; onClose: () => void; onDone: (message: string) => void }) {
  return (
    <Dialog open={home !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="gap-3 sm:max-w-md">{home ? <RemoveBody key={home.id} home={home} onClose={onClose} onDone={onDone} /> : null}</DialogContent>
    </Dialog>
  );
}

function RemoveBody({ home, onClose, onDone }: { home: HomeView; onClose: () => void; onDone: (message: string) => void }) {
  const { t } = useI18n();
  const [wipe, setWipe] = useState(false);
  const remove = useHomeRemoveMutation();
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('v.hm_rm_title', { id: home.id })}</DialogTitle>
        <DialogDescription>{t('v.hm_rm_body')}</DialogDescription>
      </DialogHeader>
      {home.managed ? (
        <Label className="flex items-start gap-2 text-[13px]">
          <Checkbox className="mt-0.5" checked={wipe} onCheckedChange={(on) => setWipe(on === true)} />
          <span>
            {t('v.hm_rm_delete')} <span className="mono break-all">{home.dir}</span>
          </span>
        </Label>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {t('v.hm_rm_kept')} <span className="mono break-all">{home.dir}</span>
        </p>
      )}
      {remove.isError ? <WriteFailure error={remove.error} /> : null}
      <CommandEcho command={homeCommand('remove', { id: home.id, deleteClone: wipe })} />
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('v.hm_cancel')}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(
              { id: home.id, deleteClone: wipe },
              {
                onSuccess: (done) => {
                  onDone(t(done.deleted ? 'v.hm_done_removed_deleted' : 'v.hm_done_removed', { id: done.id }));
                  onClose();
                },
              }
            )
          }
        >
          {t('v.hm_rm_confirm')}
        </Button>
      </DialogFooter>
    </>
  );
}
