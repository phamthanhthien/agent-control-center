import { lazy, Suspense, type ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'next-themes';
import { Toaster } from '@/components/common/Toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queryClient } from '@/configs/query-client';

// Dev only: the import is behind a constant the build replaces, so production bundles never contain the devtools.
const QueryDevtools = import.meta.env.DEV ? lazy(() => import('@tanstack/react-query-devtools').then((mod) => ({ default: mod.ReactQueryDevtools }))) : null;

/** Query client, theme (`acc-theme`, as apps/web), tooltips and the error toaster. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem storageKey="acc-theme">
        <TooltipProvider delay={150} closeDelay={100}>
          {children}
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
      {QueryDevtools ? (
        <Suspense fallback={null}>
          <QueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  );
}
