import { useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import { Icon, type IconName } from '@/components/common/Icon';
import { Segmented } from '@/components/common/Segmented';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { setPrefs, usePrefs, type Locale } from '@/hooks/usePrefs';
import { SettingsHeader } from '../components/SettingsHeader';

const THEMES: { value: string; icon: IconName; label: 'system' | 'light' | 'dark' }[] = [
  { value: 'system', icon: 'monitor', label: 'system' },
  { value: 'light', icon: 'sun', label: 'light' },
  { value: 'dark', icon: 'moon', label: 'dark' },
];

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
      <div>
        <p className="text-[13px] font-medium">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

/** Settings > Display: theme, language, density and redact names. All of them live in this browser (same keys as apps/web). */
export function DisplayPage() {
  const { t, locale, setLocale } = useI18n();
  const prefs = usePrefs();
  const { theme, setTheme } = useTheme();
  // next-themes reads localStorage on the client's first render; show the pressed state only after mount.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  return (
    <div data-page="settings-display" className="max-w-4xl space-y-4">
      <SettingsHeader title={t('v.di_title')} sub={t('v.di_sub')} />
      <SectionMotion index={1}>
        <Card size="flat" render={<section aria-labelledby="h-app" />}>
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <Icon n="sun" />
            <h2 id="h-app" className="text-[15px] font-semibold">
              {t('d.set.appearance')}
            </h2>
          </div>
          <div className="divide-y">
            <Row title={t('v.di_theme')} hint={t('v.di_theme_h')}>
              <Segmented
                value={mounted ? (theme ?? 'system') : ''}
                onValueChange={setTheme}
                aria-label={t('v.di_theme')}
                options={THEMES.map((item) => ({
                  value: item.value,
                  label: (
                    <>
                      <Icon n={item.icon} />
                      {t(`t.theme_${item.label}`)}
                    </>
                  ),
                }))}
              />
            </Row>
            <Row title={t('v.di_lang')} hint={t('v.di_lang_h')}>
              <Segmented
                value={locale}
                onValueChange={(next) => setLocale(next as Locale)}
                aria-label={t('v.di_lang')}
                options={[
                  {
                    value: 'vi',
                    label: (
                      <>
                        <Icon n="globe" />
                        Ti{'\u1ebf'}ng Vi{'\u1ec7'}t
                      </>
                    ),
                  },
                  {
                    value: 'en',
                    label: (
                      <>
                        <Icon n="globe" />
                        English
                      </>
                    ),
                  },
                ]}
              />
            </Row>
            <Row title={t('v.di_density')} hint={t('v.di_density_h')}>
              <Segmented
                value={prefs.density}
                onValueChange={(next) => setPrefs({ density: next })}
                aria-label={t('v.di_density')}
                options={[
                  { value: 'default', label: t('v.di_density_default') },
                  { value: 'compact', label: t('v.di_density_compact') },
                ]}
              />
            </Row>
            <Row title={t('v.di_redact')} hint={t('v.di_redact_h')}>
              <Segmented
                value={prefs.redact ? 'on' : 'off'}
                onValueChange={(next) => setPrefs({ redact: next === 'on' })}
                aria-label={t('v.di_redact')}
                options={[
                  { value: 'off', label: t('m.ws.off') },
                  { value: 'on', label: t('m.ws.on') },
                ]}
              />
            </Row>
          </div>
        </Card>
      </SectionMotion>
    </div>
  );
}
