'use client';

import { useRef, useState } from 'react';
import type { InstallPreview } from '@acc/cli';
import { Button } from '@acc/ui/components/button';
import { Input } from '@acc/ui/components/input';
import { cn } from '@acc/ui/lib/utils';
import { Icon } from '@/components/common/icon';
import { DropTooBigError, readDropped, readPicked, type DroppedFile } from '@/features/library/lib/read-dropped';
import { InstallDialog } from './install-dialog';
import { useQi } from './use-qi';

type Prepared = { ok: true; preview: InstallPreview } | { ok: false; message: string };

/**
 * The top of the Library: one box for a link, an npx command or MCP JSON, and a drop zone for a folder, a .zip or a SKILL.md.
 * Both only read the source and open the preview; nothing is installed until the owner confirms there.
 */
export function QuickInstall() {
  const t = useQi();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [open, setOpen] = useState<{ preview: InstallPreview; input: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const send = async (form: FormData, input: string | null) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/install/prepare', { method: 'POST', body: form });
      const data = (await res.json()) as Prepared;
      if (data.ok) setOpen({ preview: data.preview, input });
      else setError(data.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'network error');
    } finally {
      setBusy(false);
    }
  };

  const submitText = () => {
    const value = text.trim();
    if (!value || busy) return;
    const form = new FormData();
    form.set('text', value);
    void send(form, value);
  };

  const submitFiles = (files: DroppedFile[]) => {
    if (files.length === 0 || busy) return;
    const form = new FormData();
    for (const item of files) {
      form.append('file', item.file, item.file.name);
      form.append('path', item.path);
    }
    void send(form, null);
  };

  const guard = async (read: () => Promise<DroppedFile[]> | DroppedFile[]) => {
    try {
      submitFiles(await read());
    } catch (failure) {
      setError(failure instanceof DropTooBigError ? t('qi.too.big') : failure instanceof Error ? failure.message : 'read error');
    }
  };

  return (
    <section aria-label={t('qi.title')} className="mb-5 space-y-2" data-testid="quick-install">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submitText();
        }}
      >
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t('qi.placeholder')}
          aria-label={t('qi.placeholder')}
          spellCheck={false}
          autoComplete="off"
          data-testid="quick-install-input"
        />
        <Button type="submit" disabled={busy || !text.trim()} data-testid="quick-install-preview">
          {busy ? <Icon n="loader" className="animate-spin" /> : <Icon n="search" />}
          {busy ? t('qi.loading') : t('qi.preview')}
        </Button>
      </form>
      <div
        role="group"
        aria-label={t('qi.drop')}
        data-testid="quick-install-drop"
        data-dragging={dragging}
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-4 py-3 text-[13px] text-muted-foreground transition-colors duration-150',
          dragging ? 'border-primary bg-primary/5 text-foreground' : 'bg-muted/30'
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const transfer = event.dataTransfer;
          void guard(() => readDropped(transfer));
        }}
      >
        <Icon n="download" className={cn('size-4 transition-transform duration-150', dragging && 'scale-125 text-primary')} />
        <span className="min-w-0 flex-1">{dragging ? t('qi.drop.active') : t('qi.drop')}</span>
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => fileInput.current?.click()} data-testid="quick-install-pick-file">
          {t('qi.pick.file')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => folderInput.current?.click()}
          data-testid="quick-install-pick-folder"
        >
          {t('qi.pick.folder')}
        </Button>
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept=".md,.mdc,.zip,.tgz,.gz,text/markdown"
          data-testid="quick-install-file-input"
          onChange={(event) => {
            const picked = event.target.files;
            void guard(() => readPicked(picked));
            event.target.value = '';
          }}
        />
        <input
          ref={folderInput}
          type="file"
          hidden
          {...({ webkitdirectory: '' } as Record<string, string>)}
          data-testid="quick-install-folder-input"
          onChange={(event) => {
            const picked = event.target.files;
            void guard(() => readPicked(picked));
            event.target.value = '';
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{t('qi.hint')}</p>
      {error ? (
        <p role="alert" className="text-xs text-error" data-testid="quick-install-error">
          {t('qi.error', { message: error })}
        </p>
      ) : null}
      {open ? <InstallDialog preview={open.preview} input={open.input} onClose={() => setOpen(null)} onInstalled={() => setText('')} /> : null}
    </section>
  );
}
