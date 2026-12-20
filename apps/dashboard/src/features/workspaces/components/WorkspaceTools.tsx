import { GatewayPanel } from './GatewayPanel';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { useEffect, useState } from 'react';
import type { WorkspaceToolRow } from '@/features/workspaces/lib/actions';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { fillConfirm } from '@/components/common/Confirm';
import { Icon } from '@/components/common/Icon';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { TOOLS_DICT, type ToolsKey } from '@/features/workspaces/lib/dict';
import { loadWorkspaceToolsAction, saveWorkspaceToolsAction } from '@/features/workspaces/lib/actions';

function useToolsText() {
  const lang = useLocale();
  return (key: ToolsKey, vars: Record<string, string | undefined> = {}) => fillConfirm(pick(TOOLS_DICT[key], lang), vars);
}

/** Per-workspace tool switches (registry/tools). Saving stores the choice and syncs the repo. */
export function WorkspaceToolsCard({ workspaceId }: { workspaceId: string }) {
  const t = useToolsText();
  const router = useRouter();
  const [rows, setRows] = useState<WorkspaceToolRow[] | null>(null);
  const [on, setOn] = useState<string[]>([]);
  const [purge, setPurge] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  // The state the page loaded with: a tool that is on there and unticked now is being switched off.
  const [initial, setInitial] = useState<string[]>([]);

  useEffect(() => {
    void (async () => {
      const res = await loadWorkspaceToolsAction(workspaceId);
      if (res.ok) {
        const enabled = res.tools.filter((tool) => tool.enabled).map((tool) => tool.id);
        setRows(res.tools);
        setOn(enabled);
        setInitial(enabled);
        setError(null);
      } else setError(res.message);
    })();
  }, [workspaceId]);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    const res = await saveWorkspaceToolsAction(workspaceId, { tools: on, purge: purge.filter((id) => !on.includes(id)) });
    setSaving(false);
    if (res.ok) {
      setNotes(res.messages);
      setSaved(true);
      setPurge([]);
      setInitial(on);
      router.refresh();
    } else setError(res.message);
  };

  return (
    <Card size="flat" render={<section />} aria-labelledby="ws-tools" className="mt-6 p-4" data-testid="workspace-tools">
      <GatewayPanel id={workspaceId} />
      <h3 id="ws-tools" className="text-[13px] font-semibold">
        {t('tools.title')}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">{t('tools.hint')}</p>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-error">
          {t('tools.load', { message: error })}
        </p>
      ) : null}
      <ul className="mt-3 space-y-3">
        {rows?.map((tool) => {
          const ticked = on.includes(tool.id);
          const switchingOff = !ticked && initial.includes(tool.id);
          return (
            <li key={tool.id}>
              <Label className="flex items-start gap-2 text-[13px] font-normal">
                <Checkbox
                  className="mt-0.5"
                  checked={ticked}
                  onCheckedChange={(next) => setOn((now) => (next ? [...new Set([...now, tool.id])] : now.filter((id) => id !== tool.id)))}
                />
                <span className="min-w-0">
                  <span className="font-medium">{tool.name}</span>{' '}
                  <span className="text-xs text-muted-foreground">
                    · {tool.description} · {t('tools.pinned', { v: tool.pinned })} ·{' '}
                    {tool.installed ? t('tools.installed', { v: tool.installed }) : t('tools.missing')}
                  </span>
                </span>
              </Label>
              {switchingOff && tool.hasData ? (
                <Label className="mt-1 ml-6 flex items-center gap-2 text-xs font-normal text-muted-foreground">
                  <Checkbox
                    checked={purge.includes(tool.id)}
                    onCheckedChange={(next) => setPurge((now) => (next ? [...new Set([...now, tool.id])] : now.filter((id) => id !== tool.id)))}
                  />
                  {t('tools.purge', { what: tool.id === 'codegraph' ? '.acc/codegraph' : tool.id })}
                </Label>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center gap-3">
        <Button type="button" variant="default" size="sm" disabled={saving || !rows} onClick={() => void save()}>
          {saving ? <Icon n="loader" className="animate-spin" /> : null}
          {saving ? t('tools.saving') : t('tools.save')}
        </Button>
        {saved ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t('tools.saved')}
          </span>
        ) : null}
      </div>
      {notes.map((note) => (
        <p key={note} className="mt-1 text-xs text-muted-foreground">
          {note}
        </p>
      ))}
    </Card>
  );
}
