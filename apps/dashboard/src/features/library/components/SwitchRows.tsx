import type { ReactNode } from 'react';
import type { SwitchData } from '@acc/server-client/browser';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/hooks/useI18n';
import { choiceOf, receivingWorkspaces, resultOf, storedChoice, type StagedSwitches, type SwitchRow } from '../lib/switch-state';
import { SwitchControl } from './SwitchControl';
import { SwitchState } from './SwitchState';

/** One row of a rule or skill list: title and text on the left, the global choice and its result on the right. */
export function SwitchListRow({
  data,
  row,
  staged,
  onStage,
  heading,
  badges,
  children,
}: {
  data: Pick<SwitchData, 'tables' | 'workspaces'>;
  row: SwitchRow;
  staged: StagedSwitches;
  onStage: (row: SwitchRow, workspaceId: string | null, state: 'on' | 'off' | 'inherit') => void;
  /** The title, usually a link to the detail page. */
  heading: ReactNode;
  badges?: ReactNode;
  /** Extra content under the text, such as a skill preview. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const receiving = receivingWorkspaces(data, row, staged);
  return (
    <li className="px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{heading}</span>
            {row.locked ? <Badge variant="primary">{t('d.lib.locked')}</Badge> : null}
            {badges}
          </p>
          <p className="mono text-xs text-muted-foreground">{row.id}</p>
          {row.description ? <p className="mt-1 line-clamp-2 text-muted-foreground">{row.description}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="text-xs text-muted-foreground" title={receiving.join(', ')}>
            {t('d.lib.repos_n', { n: receiving.length, total: row.projectWorkspace ? 1 : data.workspaces.length })}
          </span>
          <SwitchState result={resultOf(data, row, null, staged)} />
          <SwitchControl
            label={t('d.lib.global_for', { name: row.title })}
            value={choiceOf(row, null, staged)}
            stored={storedChoice(row, null)}
            disabled={row.locked}
            onChange={(state) => onStage(row, null, state)}
          />
        </div>
      </div>
      {children}
    </li>
  );
}
