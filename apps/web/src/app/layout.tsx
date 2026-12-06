import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { CommandPalette } from '@/components/layout/command-palette';
import { SearchTriggerFallback } from '@/components/common/page-fallback';
import { Shell } from '@/components/layout/shell';
import { ThemeProvider } from '@/components/layout/theme-provider';
import { ServerLocale } from '@/lib/i18n/locale-sync';
import { readLocale } from '@/lib/server/locale';
import { readShellData, searchEntries } from '@/lib/server/dashboard';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

// Density, language and redaction before first paint. The theme class is next-themes' job (ThemeProvider).
const boot = `(function(){try{var r=document.documentElement;r.dataset.density=localStorage.getItem('acc-density')||'default';var l=localStorage.getItem('acc-lang');r.lang=l||'en';if(l&&document.cookie.indexOf('acc-lang=')<0)document.cookie='acc-lang='+l+'; path=/; max-age=31536000; samesite=lax';if(localStorage.getItem('acc-redact')==='1')r.classList.add('redact');}catch(e){}})();`;

export const metadata: Metadata = {
  title: 'Agent Control Center',
  description: 'Local dashboard for rules sync, drift and machines.',
};

async function CommandPaletteLoader() {
  await connection();
  const entries = await searchEntries();
  return <CommandPalette entries={entries} />;
}

async function ShellLoader({ children }: { children: React.ReactNode }) {
  await connection();
  const shell = await readShellData();
  // The sidebar's own cookie, so the first render is already collapsed or expanded.
  const sidebarOpen = (await cookies()).get('sidebar_state')?.value !== 'false';
  const locale = await readLocale();
  return (
    <>
      <ServerLocale locale={locale} />
      <Shell
        {...shell}
        sidebarOpen={sidebarOpen}
        palette={
          <Suspense fallback={<SearchTriggerFallback />}>
            <CommandPaletteLoader />
          </Suspense>
        }
      >
        {children}
      </Shell>
    </>
  );
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: boot }} />
      </head>
      <body>
        <ThemeProvider>
          <AnimateUIProvider tempo={1}>
            <Suspense
              fallback={
                <Shell driftCount={0} machines={[]} rulesVersion={null} palette={<SearchTriggerFallback />}>
                  {children}
                </Shell>
              }
            >
              <ShellLoader>{children}</ShellLoader>
            </Suspense>
          </AnimateUIProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
