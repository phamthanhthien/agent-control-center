import { useState } from 'react';
import type { SwitchDataPage } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Icon } from '@/components/common/Icon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import type { StagedSwitches, SwitchRow } from '../lib/switch-state';
import { SkillPreview } from './SkillPreview';
import { SwitchListRow } from './SwitchRows';

type Stage = (row: SwitchRow, workspaceId: string | null, state: 'on' | 'off' | 'inherit') => void;

/** One page of the skills. A skill's body is loaded only when its preview is opened. */
export function SkillsList({ data, staged, onStage }: { data: SwitchDataPage; staged: StagedSwitches; onStage: Stage }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  if (data.skills.length === 0) {
    return (
      <Card size="flat" render={<p />} className="px-4 py-8 text-center text-[13px] text-muted-foreground">
        {t('d.lib.none')}
      </Card>
    );
  }
  return (
    <Card size="flat" render={<section aria-label={t('d.lib.nav.skills')} />} className="overflow-hidden">
      <ul className="divide-y">
        {data.skills.map((skill) => (
          <SwitchListRow
            key={skill.id}
            data={data}
            row={skill}
            staged={staged}
            onStage={onStage}
            heading={
              <Link className="hover:underline" to="/library/skills/$id" params={{ id: skill.id }}>
                {skill.title}
              </Link>
            }
            badges={
              <>
                <Badge variant="tag">{skill.invocation}</Badge>
                {skill.speckit ? <Badge variant="tag">Spec Kit · {skill.speckit.source}</Badge> : null}
                {skill.speckit ? null : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-expanded={open === skill.id}
                    onClick={() => setOpen(open === skill.id ? null : skill.id)}
                  >
                    <Icon n={open === skill.id ? 'chevd' : 'chev'} />
                    {t('d.lib.preview')}
                  </Button>
                )}
              </>
            }
          >
            {open === skill.id ? <SkillPreview name={skill.id} /> : null}
          </SwitchListRow>
        ))}
      </ul>
    </Card>
  );
}
