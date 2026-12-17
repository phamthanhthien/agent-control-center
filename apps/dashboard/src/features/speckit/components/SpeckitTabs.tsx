import { Link } from '@tanstack/react-router';
import { TabIndicator } from '@/components/common/SectionMotion';
import { useI18n } from '@/hooks/useI18n';

/** The Spec Kit pages as tabs: the preset and specs overview, the extensions, and the flow defaults. */
export function SpeckitTabs({ current }: { current: 'preset' | 'extensions' | 'defaults' }) {
  const { t } = useI18n();
  return (
    <div className="flex gap-6 border-b" role="tablist" aria-label={t('d.sk.title')}>
      <Link role="tab" className="tab" data-motion="" to="/library/speckit/preset" aria-selected={current === 'preset'}>
        {t('d.sk.tab_preset')}
        {current === 'preset' ? <TabIndicator layoutId="speckit-tabs" /> : null}
      </Link>
      <Link role="tab" className="tab" data-motion="" to="/library/speckit/extensions" aria-selected={current === 'extensions'}>
        {t('d.sk.tab_extensions')}
        {current === 'extensions' ? <TabIndicator layoutId="speckit-tabs" /> : null}
      </Link>
      <Link role="tab" className="tab" data-motion="" to="/library/speckit/defaults" aria-selected={current === 'defaults'}>
        {t('d.sk.tab_defaults')}
        {current === 'defaults' ? <TabIndicator layoutId="speckit-tabs" /> : null}
      </Link>
    </div>
  );
}
