import { lazy, Suspense, type ReactNode } from 'react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/common/Toaster';
import { ThemeProvider } from '@/components/layout/ThemeProvider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { queryClient } from '@/configs/query-client';

// Dev only: the import is behind a constant the build replaces, so production bundles never contain the devtools.
const QueryDevtools = import.meta.env.DEV ? lazy(() => import('@tanstack/react-query-devtools').then((mod) => ({ default: mod.ReactQueryDevtools }))) : null;

/** Query client, theme (`acc-theme`), animate-ui tempo, tooltips and the error toaster (apps/web app/layout.tsx providers). */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AnimateUIProvider tempo={1}>
          <TooltipProvider delay={150} closeDelay={100}>
            {children}
            <Toaster />
          </TooltipProvider>
        </AnimateUIProvider>
      </ThemeProvider>
      {QueryDevtools ? (
        <Suspense fallback={null}>
          <QueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
        </Suspense>
      ) : null}
    </QueryClientProvider>
  );
}
