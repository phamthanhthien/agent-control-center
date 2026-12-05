'use client';

import { ThemeProvider as NextThemesProvider } from 'next-themes';

/** next-themes with Tailwind's class strategy. `acc-theme` is the key the app has always used, so saved choices carry over. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem storageKey="acc-theme">
      {children}
    </NextThemesProvider>
  );
}
