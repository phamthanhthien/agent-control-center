'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Checkbox } from '@acc/ui/components/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@acc/ui/components/dialog';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { Switch } from '@acc/ui/components/switch';
import { Tag } from '@acc/ui/components/tag';
import { fillConfirm } from '@/components/common/confirm';
import { FormSelect } from '@/components/common/form-select';
import { Icon } from '@/components/common/icon';
import { R, useRedact } from '@/components/common/redact';
import { ADAPTERS } from '@/components/common/repo-common';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { ADD_DICT, type AddKey } from '@/features/workspaces/dict';
import { addWorkspaceAction, browseFolders, loadAddOptions } from '@/features/workspaces/server/actions';
import type { AddOptions, AddResult } from '@/features/workspaces/server/add';
import type { BrowseResult, FolderListing } from '@/features/workspaces/server/browse';

/** Add workspace copy with `{x}` placeholders filled. A missing key is a type error. */
export function useAdd() {
  const lang = useLocale();
  return (key: AddKey, vars: Record<string, string | number | null | undefined> = {}) =>
    fillConfirm(
      pick(ADD_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === null || value === undefined ? undefined : String(value)]))
    );
}

type Failure = Extract<AddResult, { ok: false }>;
type Success = Extract<AddResult, { ok: true }>;

export function AddWorkspaceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-3 overflow-y-auto sm:max-w-2xl">
        {/* The dialog content unmounts when it closes, so every opening starts with a fresh form. */}
        <AddForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AddForm({ onClose }: { onClose: () => void }) {
  const t = useAdd();
  const router = useRouter();
  const redact = useRedact();
  const [options, setOptions] = useState<AddOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [typed, setTyped] = useState('');
  const [delivery, setDelivery] = useState<'local' | 'commit'>('local');
  const [profile, setProfile] = useState('');
  // Tool ids that are ticked. Starts from the registry defaults once the options are loaded.
  const [tools, setTools] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [success, setSuccess] = useState<Success | null>(null);
  const ticket = useRef(0);

  const show = (res: BrowseResult) => {
    setBusy(false);
    if (res.ok) {
      setListing(res);
      setTyped(res.path);
      setBrowseError(null);
    } else {
      setBrowseError(res.code);
    }
  };
  const go = async (folder: string | null, showHidden: boolean) => {
    const mine = ++ticket.current;
    setBusy(true);
    const res = await browseFolders(folder, showHidden);
    if (mine === ticket.current) show(res);
  };

  // Load the options and the home folder once, when the form mounts.
  useEffect(() => {
    void (async () => {
      const res = await loadAddOptions();
      if (res.ok) {
        setOptions(res.options);
        setDelivery(res.options.defaultDelivery);
        setTools(res.options.tools.filter((tool) => tool.default).map((tool) => tool.id));
        setLoadError(null);
      } else {
        setLoadError(res.message);
      }
    })();
    void (async () => {
      const res = await browseFolders(null, false);
      if (ticket.current === 0) show(res);
    })();
  }, []);

  const current = listing?.current ?? null;
  const canAdd = Boolean(current && current.problem === null && current.root) && !browseError && !adding && !success;
  const problemText = (check: { problem: string | null; id: string | null; otherId: string | null; otherPath: string | null }) =>
    check.problem ? t(`add.p.${check.problem}` as AddKey, { id: check.id, other: check.otherId, path: check.otherPath }) : null;
  const failureText = (f: Failure) => t(`add.p.${f.code}` as AddKey, { id: f.id, other: f.otherId, path: f.otherPath, message: f.message });

  const submit = async () => {
    if (!current?.root) return;
    setAdding(true);
    setFailure(null);
    const res = await addWorkspaceAction({ path: current.root, delivery, profile: profile || null, tools });
    setAdding(false);
    if (res.ok) {
      setSuccess(res);
      router.refresh();
    } else {
      setFailure(res);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-[15px] font-semibold">{t('add.title')}</DialogTitle>
        <DialogDescription className="text-[13px] text-muted-foreground">{t('add.sub')}</DialogDescription>
      </DialogHeader>

      {success ? (
        <div role="status" className="space-y-3">
          <div className="flex items-start gap-3 rounded-md border bg-muted/40 p-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-synced/15 text-synced">
              <Icon n="check" />
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-semibold">
                <R>{t('add.ok.title', { id: success.id })}</R>
              </p>
              <p className="text-xs text-muted-foreground">{t('add.ok.body', { written: success.written, skipped: success.trackedSkipped, errors: 0 })}</p>
              <p className="mono mt-1 truncate text-xs text-muted-foreground">
                <R>{success.path}</R>
              </p>
              {success.tools
                .flatMap((tool) => (tool.message ? [tool] : []))
                .map((tool) => (
                  <p key={tool.id} className="mt-1 text-xs text-muted-foreground">
                    {t('add.tools.note', { message: tool.message })}
                  </p>
                ))}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onClose()}>
              {t('add.done')}
            </Button>
            <Button type="button" variant="default" render={<Link href={`/workspaces/${encodeURIComponent(success.id)}`} />} nativeButton={false}>
              {t('add.ok.open')}
            </Button>
          </DialogFooter>
        </div>
      ) : (
        <>
          <section aria-labelledby="add-folder" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 id="add-folder" className="lbl">
                {t('add.folder')}
              </h3>
              <Label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch size="sm" checked={hidden} onCheckedChange={(next) => (setHidden(next), void go(listing?.path ?? null, next))} />
                {t('add.hidden')}
              </Label>
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void go(typed, hidden);
              }}
            >
              <Label className="sr-only" htmlFor="add-path">
                {t('add.path')}
              </Label>
              <Input
                id="add-path"
                className="mono flex-1"
                value={redact(typed)}
                readOnly={redact(typed) !== typed}
                placeholder={t('add.path.ph')}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setTyped(e.target.value)}
              />
              <Button type="submit" variant="secondary" disabled={busy || typed.trim() === ''}>
                {t('add.go')}
              </Button>
            </form>
            <nav aria-label={t('add.crumbs')} className="flex flex-wrap items-center gap-1 text-xs">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t('add.up')}
                disabled={!listing?.parent || busy}
                onClick={() => listing?.parent && void go(listing.parent, hidden)}
              >
                <Icon n="chev" className="-rotate-90" />
              </Button>
              {listing?.crumbs.map((crumb, i) => (
                <span key={crumb.path} className="flex items-center gap-1">
                  {i > 0 ? <span className="text-muted-foreground">/</span> : null}
                  <button
                    type="button"
                    className="mono rounded px-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    aria-current={i === listing.crumbs.length - 1 ? 'location' : undefined}
                    onClick={() => void go(crumb.path, hidden)}
                  >
                    <R>{crumb.name}</R>
                  </button>
                </span>
              ))}
            </nav>
            {browseError ? (
              <p role="alert" className="text-xs text-error">
                {t(`add.e.${browseError}` as AddKey)}
              </p>
            ) : null}
            <div className="max-h-56 overflow-y-auto rounded-md border" role="region" aria-label={t('add.folder')} tabIndex={0}>
              {busy && !listing ? <p className="px-3 py-6 text-center text-xs text-muted-foreground">{t('add.loading')}</p> : null}
              {listing && listing.entries.length === 0 ? <p className="px-3 py-6 text-center text-xs text-muted-foreground">{t('add.none')}</p> : null}
              <ul className="divide-y text-[13px]">
                {listing?.entries.map((entry) => (
                  <li key={entry.path}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
                      onClick={() => void go(entry.path, hidden)}
                    >
                      <Icon n={entry.isRepoRoot ? 'gitbranch' : 'folder'} className={entry.isRepoRoot ? 'text-primary' : 'text-muted-foreground'} />
                      <span className="mono min-w-0 flex-1 truncate">
                        <R>{entry.name}</R>
                      </span>
                      {entry.isRepoRoot ? <Tag>{t('add.tag.repo')}</Tag> : null}
                      {entry.registeredId ? <Tag>{t('add.tag.reg')}</Tag> : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            {listing?.truncated ? <p className="text-xs text-muted-foreground">{t('add.more', { n: listing.entries.length })}</p> : null}
            <p className="text-xs text-muted-foreground">{t('add.limit')}</p>
            {current ? (
              <div className="rounded-md border bg-muted/40 p-3 text-[13px]" role="status" aria-live="polite">
                {current.problem ? (
                  <p className="flex items-start gap-2 text-error">
                    <Icon n="alert" className="mt-0.5" />
                    <span>
                      <R>{problemText(current) ?? ''}</R>
                    </span>
                  </p>
                ) : (
                  <dl className="grid grid-cols-[8rem_1fr] gap-y-1">
                    <dt className="text-muted-foreground">{t('add.id')}</dt>
                    <dd className="mono">
                      <R>{current.id ?? ''}</R> <span className="font-sans text-xs text-muted-foreground">· {t('add.idHint')}</span>
                    </dd>
                    <dt className="text-muted-foreground">{t('add.root')}</dt>
                    <dd className="mono truncate">
                      <R>{current.root ?? ''}</R>
                    </dd>
                    {current.root && listing && current.root !== listing.path ? (
                      <dd className="col-span-2 text-xs text-muted-foreground">{t('add.inside')}</dd>
                    ) : null}
                  </dl>
                )}
              </div>
            ) : null}
          </section>

          <section aria-labelledby="add-opts" className="space-y-3">
            <h3 id="add-opts" className="lbl">
              {t('add.opts')}
            </h3>
            {loadError ? (
              <p role="alert" className="text-xs text-error">
                {t('add.e.load', { message: loadError })}
              </p>
            ) : null}
            <div>
              <p className="mb-1 text-xs font-medium">{t('add.adapters')}</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {ADAPTERS.map((adapter) => {
                  const on = options?.targets.find((target) => target.id === adapter.id)?.enabled ?? false;
                  return (
                    <Tag key={adapter.id} className={on ? '' : 'opacity-50'}>
                      {adapter.name} · {on ? t('add.on') : t('add.off')}
                    </Tag>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('add.adapters.h')}{' '}
                <Link href="/settings/ai-tools" className="text-primary hover:underline">
                  {t('add.adapters.link')}
                </Link>
              </p>
            </div>
            {options && options.tools.length > 0 ? (
              <fieldset className="space-y-1.5">
                <legend className="mb-1 text-xs font-medium">{t('add.tools')}</legend>
                {options.tools.map((tool) => (
                  <Label key={tool.id} className="flex items-start gap-2 text-[13px] font-normal">
                    <Checkbox
                      className="mt-0.5"
                      checked={tools.includes(tool.id)}
                      onCheckedChange={(next) => setTools((now) => (next ? [...new Set([...now, tool.id])] : now.filter((id) => id !== tool.id)))}
                    />
                    <span className="min-w-0">
                      <span className="font-medium">{tool.name}</span> <span className="text-xs text-muted-foreground">· {tool.description}</span>
                    </span>
                  </Label>
                ))}
                <p className="text-xs text-muted-foreground">{t('add.tools.h')}</p>
              </fieldset>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Label className="block text-xs font-medium">
                {t('add.delivery')}
                <FormSelect
                  value={delivery}
                  triggerClassName="mt-1 w-full"
                  onValueChange={(next) => setDelivery(next === 'commit' ? 'commit' : 'local')}
                  options={[
                    { value: 'local', label: t('add.delivery.local') },
                    { value: 'commit', label: t('add.delivery.commit') },
                  ]}
                />
              </Label>
              {options && options.profiles.length > 0 ? (
                <Label className="block text-xs font-medium">
                  {t('add.profile')}
                  <FormSelect
                    value={profile}
                    allowEmpty
                    emptyLabel={t('add.profile.none')}
                    triggerClassName="mt-1 w-full"
                    onValueChange={setProfile}
                    options={options.profiles.map((id) => ({ value: id, label: id }))}
                  />
                </Label>
              ) : null}
            </div>
          </section>

          {failure ? (
            <p role="alert" className="flex items-start gap-2 text-[13px] text-error">
              <Icon n="alert" className="mt-0.5" />
              <span>
                <R>{failureText(failure)}</R>
              </span>
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onClose()}>
              {t('add.cancel')}
            </Button>
            <Button type="button" variant="default" disabled={!canAdd} onClick={() => void submit()}>
              {adding ? <Icon n="loader" className="animate-spin" /> : <Icon n="plus" />}
              {adding ? t('add.working') : t('add.submit')}
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}
