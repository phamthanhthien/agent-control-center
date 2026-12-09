'use client';

import { Badge } from '@acc/ui/components/badge';
import { Checkbox } from '@acc/ui/components/checkbox';
import { cn } from '@acc/ui/lib/utils';
import { splitPath } from '@/features/console/lib/changes-view';
import type { ChangeFile } from '@/features/console/server/changes';
import { useV } from '@/lib/i18n/use-i18n';
import type { V4Key } from '@/lib/i18n/v4';

const STATUS_KEY: Record<ChangeFile['status'], V4Key> = { A: 'chg_status_A', M: 'chg_status_M', D: 'chg_status_D', R: 'chg_status_R' };
const STATUS_VARIANT = { A: 'synced', M: 'primary', D: 'error', R: 'drift' } as const;

/** One changed file: tick box for the commit, status letter, path, line counts, and which turns edited it. */
function FileRow({
  file,
  selected,
  checked,
  onSelect,
  onCheck,
}: {
  file: ChangeFile;
  selected: boolean;
  checked: boolean;
  onSelect: () => void;
  onCheck: (on: boolean) => void;
}) {
  const v = useV();
  const { dir, name } = splitPath(file.path);
  return (
    <li
      className={cn(
        'flex items-start gap-2 rounded-md border border-transparent px-2 py-1.5 text-xs hover:bg-accent',
        selected && 'border-primary/40 bg-accent'
      )}
      data-change-file={file.path}
      data-selected={selected || undefined}
    >
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(on) => onCheck(on === true)} aria-label={v('chg_pick', { path: file.path })} />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onSelect}
          aria-current={selected ? 'true' : undefined}
        >
          <Badge variant={STATUS_VARIANT[file.status]} className="mono w-5 justify-center px-0" title={v(STATUS_KEY[file.status])}>
            {file.status}
          </Badge>
          <span className="sr-only">{v(STATUS_KEY[file.status])}</span>
          <span className="mono min-w-0 flex-1 truncate" title={file.path}>
            <span className="text-muted-foreground">{dir}</span>
            <span className="font-medium">{name}</span>
          </span>
          <span className="mono shrink-0 whitespace-nowrap">
            {file.binary || file.added === null ? (
              <span className="text-muted-foreground">bin</span>
            ) : (
              <>
                <span className="text-diff-add">+{file.added}</span> <span className="text-diff-del">−{file.removed ?? 0}</span>
              </>
            )}
          </span>
        </button>
        {file.oldPath ? <p className="mono mt-0.5 truncate pl-6.5 text-[11px] text-muted-foreground">{v('chg_renamed_from', { path: file.oldPath })}</p> : null}
        <ul className="mt-1 flex flex-wrap items-center gap-1 pl-6.5" aria-label="turns">
          {file.turns.map((turn) => (
            <li key={turn}>
              <Badge variant="tag" className="px-1.5 text-[10px]">
                {v('chg_turn', { n: turn })}
              </Badge>
            </li>
          ))}
          {file.unknownTurn ? (
            <li>
              <Badge variant="outline" className="px-1.5 text-[10px]" title={v('chg_turn_unknown_hint')}>
                {v('chg_turn_unknown')}
              </Badge>
            </li>
          ) : null}
          {file.wasDirty ? (
            <li>
              <Badge variant="drift" className="px-1.5 text-[10px]" title={v('chg_was_dirty_hint')}>
                {v('chg_was_dirty')}
              </Badge>
            </li>
          ) : null}
        </ul>
      </div>
    </li>
  );
}

export function FileList({
  files,
  selectedPath,
  checked,
  onSelect,
  onCheck,
}: {
  files: ChangeFile[];
  selectedPath: string | null;
  checked: Set<string>;
  onSelect: (path: string) => void;
  onCheck: (path: string, on: boolean) => void;
}) {
  const v = useV();
  return (
    <ul className="space-y-0.5" aria-label={v('chg_files_aria')}>
      {files.map((file) => (
        <FileRow
          key={file.path}
          file={file}
          selected={file.path === selectedPath}
          checked={checked.has(file.path)}
          onSelect={() => onSelect(file.path)}
          onCheck={(on) => onCheck(file.path, on)}
        />
      ))}
    </ul>
  );
}
