import { Icon } from '@/components/common/Icon';
import { Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import type { SpeckitData } from '@/services/api/integrations-types';
import { constitutionCounts, specifyNumber } from '../lib/speckit';

/** Four figures: the specify CLI, the preset, the integrations in use and the constitutions. */
export function SpeckitSummary({ data }: { data: SpeckitData }) {
  const { t } = useI18n();
  const { present, none } = constitutionCounts(data.constitutions);
  return (
    <Stagger as="section" className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label={t('d.sk.versions')}>
      <StaggerItem>
        <Card size="flat" className="h-full p-4">
          <p className="lbl">{t('d.sk.cli')}</p>
          <p className="mono mt-1 text-2xl font-semibold">{specifyNumber(data.specifyVersion) ?? DASH}</p>
          {data.specifyVersion ? (
            <p className="mt-1 flex items-center gap-1 text-xs text-synced">
              <Icon n="check" />
              {t('d.sk.installed')}
            </p>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-xs text-drift">
              <Icon n="alert" />
              {t('d.sk.not_installed')}
            </p>
          )}
        </Card>
      </StaggerItem>
      <StaggerItem>
        <Card size="flat" className="h-full p-4">
          <p className="lbl">
            {t('d.sk.preset')} <span className="mono normal-case">{data.presetName}</span>
          </p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{data.presetFiles}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('d.sk.preset_files', { n: data.presetFiles })}</p>
        </Card>
      </StaggerItem>
      <StaggerItem>
        <Card size="flat" className="h-full p-4">
          <p className="lbl">{t('d.sk.integrations')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {data.integrationsInUse.length}
            <span className="text-base font-normal text-muted-foreground"> / {data.integrationTotal}</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{data.integrationsInUse.join(', ') || DASH}</p>
        </Card>
      </StaggerItem>
      <StaggerItem>
        <Card size="flat" className="h-full p-4">
          <p className="lbl">{t('d.sk.constitution')}</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">
            {present}
            <span className="text-base font-normal text-muted-foreground">
              {' '}
              / {data.workspaces.length} {t('d.sk.ok')}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{t('d.sk.constitution_none', { n: none })}</p>
        </Card>
      </StaggerItem>
    </Stagger>
  );
}
