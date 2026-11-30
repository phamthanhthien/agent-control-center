import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { CommandPalette } from '@/components/layout/command-palette';
import { SearchTriggerFallback } from '@/components/common/page-fallback';
import { Shell } from '@/components/layout/shell';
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

const boot = `(function(){try{var t=localStorage.getItem('acc-theme')||'system';var dark=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.classList.toggle('dark',dark);r.dataset.themePref=t;r.dataset.density=localStorage.getItem('acc-density')||'default';var lang=localStorage.getItem('acc-lang')||'en';document.documentElement.lang=lang;if(localStorage.getItem('acc-redact')==='1')document.documentElement.classList.add('redact');if(t==='system')matchMedia('(prefers-color-scheme: dark)').addEventListener('change',function(e){if((localStorage.getItem('acc-theme')||'system')==='system')document.documentElement.classList.toggle('dark',e.matches);});}catch(e){}})();`;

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
  return (
    <Shell
      {...shell}
      palette={
        <Suspense fallback={<SearchTriggerFallback />}>
          <CommandPaletteLoader />
        </Suspense>
      }
    >
      {children}
    </Shell>
  );
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: boot }} />
      </head>
      <body>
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
      </body>
    </html>
  );
}
