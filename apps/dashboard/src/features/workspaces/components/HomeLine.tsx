import { useState } from 'react';
import type { WorkspaceHomeView } from '@acc/server-client/browser';
import { AppLink as Link } from '@/components/common/AppLink';
import { CommandEcho, WriteFailure } from '@/components/common/CommandEcho';
import { Icon } from '@/components/common/Icon';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { useHomeResetMutation } from '@/services/mutations/homes/useHomeMutations';
import { matchedByLabel } from '@/lib/home-match';

/**
 * The Home line of a workspace page (docs/design/home-repo.md 8): the home and manifest the repo matched, how it matched,
 * and the fields where this machine differs from the manifest, with "Use manifest values". It shows nothing for a repo
 * that no home describes, so a machine without homes sees no new line.
 */
export function HomeLine({ workspaceId, data }: { workspaceId: string; data: WorkspaceHomeView }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState('');
  const reset = useHomeResetMutation();
  const home = data.home;
  if (!home && data.warnings.length === 0) return null;
  const how = home ? matchedByLabel(home.matchedBy) : null;
  const differ = data.differences.length;
  return (
    <div data-part="home-line" className="space-y-1.5 text-[13px]">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="lbl">{t('v.hm_line_label')}</span>
        {home ? (
          <>
            <Link href="/settings/homes" className="mono hover:underline">
              {home.homeId}
            </Link>
            <span className="text-muted-foreground">/</span>
            <span className="mono" title={home.file}>
              {home.manifestId}
            </span>
            <Tag>{how ? t(how) : home.matchedBy}</Tag>
            {data.group ? <Tag>{t('v.hm_line_group', { group: data.group })}</Tag> : null}
            {data.team ? <Tag>{t('v.hm_line_team', { team: data.team })}</Tag> : null}
            {home.recorded ? null : <span className="text-xs text-muted-foreground">{t('v.hm_line_unrecorded')}</span>}
            {differ === 0 ? (
              <StatusBadge kind="synced">
                <Icon n="check" />
                {t('v.hm_line_match')}
              </StatusBadge>
            ) : (
              <StatusBadge kind="drift">
                <Icon n="alert" />
                {differ === 1 ? t('v.hm_ws_diff_one') : t('v.hm_ws_diff_n', { n: differ })}
              </StatusBadge>
            )}
          </>
        ) : (
          <span className="text-muted-foreground">{t('v.hm_line_none')}</span>
        )}
      </p>
      {data.warnings.map((warning) => (
        <p key={warning} className="text-xs text-drift">
          {warning}
        </p>
      ))}
      {differ > 0 ? (
        <>
          <ul className="space-y-0.5 text-xs">
            {data.differences.map((item) => (
              <li key={item.field}>
                <span className="mono">{item.field}</span>: {t('v.hm_line_manifest')} <span className="mono">{item.manifest}</span>, {t('v.hm_line_here')}{' '}
                <span className="mono">{item.here}</span>
              </li>
            ))}
          </ul>
          <Button type="button" size="sm" variant="secondary" onClick={() => setAsking(true)}>
            {t('v.hm_line_use')}
          </Button>
        </>
      ) : null}
      {notice ? (
        <p role="status" className="text-xs text-synced">
          {notice}
        </p>
      ) : null}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="gap-3 sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('v.hm_line_confirm_title', { ws: workspaceId })}</DialogTitle>
            <DialogDescription>{t('v.hm_line_confirm_body')}</DialogDescription>
          </DialogHeader>
          {reset.isError ? <WriteFailure error={reset.error} /> : null}
          <CommandEcho command={`acc home reset ${workspaceId}`} />
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setAsking(false)}>
              {t('v.hm_cancel')}
            </Button>
            <Button
              type="button"
              disabled={reset.isPending}
              onClick={() =>
                reset.mutate(workspaceId, {
                  onSuccess: (done) => {
                    setNotice(done.message);
                    setAsking(false);
                  },
                })
              }
            >
              {t('v.hm_line_use')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
