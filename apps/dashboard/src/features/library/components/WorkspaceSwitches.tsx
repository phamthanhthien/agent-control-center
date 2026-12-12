import type { SwitchData } from '@acc/server-client/browser';
import { R } from '@/components/common/Redact';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { choiceOf, resultOf, storedChoice, type StagedSwitches, type SwitchRow } from '../lib/switch-state';
import { SwitchControl } from './SwitchControl';
import { SwitchState } from './SwitchState';

/** Per-workspace choices of one rule or skill, and what each comes to. A project rule can only be on in its own workspace. */
export function WorkspaceSwitches({
  data,
  row,
  staged,
  onStage,
}: {
  data: Pick<SwitchData, 'tables' | 'workspaces'>;
  row: SwitchRow;
  staged: StagedSwitches;
  onStage: (row: SwitchRow, workspaceId: string | null, state: 'on' | 'off' | 'inherit') => void;
}) {
  const { t } = useI18n();
  const workspaces = row.projectWorkspace ? row.workspaces.filter((item) => item.id === row.projectWorkspace) : row.workspaces;
  if (workspaces.length === 0) return <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.lib.ws_none')}</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('d.lib.c.repo')}</TableHead>
          <TableHead>{t('d.lib.c.result')}</TableHead>
          <TableHead>{t('d.lib.c.choice')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {workspaces.map((workspace) => (
          <TableRow key={workspace.id}>
            <TableCell className="mono text-xs">
              <R kind="repo">{workspace.id}</R>
            </TableCell>
            <TableCell>
              <SwitchState result={resultOf(data, row, workspace.id, staged)} />
            </TableCell>
            <TableCell>
              <SwitchControl
                label={t('d.lib.repo_for', { name: workspace.id })}
                value={choiceOf(row, workspace.id, staged)}
                stored={storedChoice(row, workspace.id)}
                disabled={row.locked}
                onChange={(state) => onStage(row, workspace.id, state)}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
