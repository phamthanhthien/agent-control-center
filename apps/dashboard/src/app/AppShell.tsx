import type { ReactNode } from 'react';
import { SearchTriggerFallback } from '@/components/common/PageFallback';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { Shell } from '@/components/layout/Shell';
import { useSearchQuery } from '@/services/queries/shell/useSearchQuery';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';

/**
 * apps/web's root layout (app/layout.tsx `ShellLoader`): the Shell with the sidebar data and the command palette. The data
 * comes from GET /api/v1/shell and GET /api/v1/search; until the shell read answers, the Shell renders with the empty
 * values apps/web uses for its loading fallback.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const shell = useShellQuery().data;
  const entries = useSearchQuery().data;
  // The sidebar's own cookie (shadcn `sidebar_state`), so a reload keeps it collapsed or expanded, as apps/web reads it on the server.
  const sidebarOpen = !document.cookie.split('; ').includes('sidebar_state=false');
  const palette = entries ? <CommandPalette entries={entries} /> : <SearchTriggerFallback />;
  if (!shell)
    return (
      <Shell driftCount={0} machines={[]} rulesVersion={null} palette={palette} sidebarOpen={sidebarOpen}>
        {children}
      </Shell>
    );
  return (
    <Shell
      driftCount={shell.driftCount}
      machines={shell.machines}
      rulesVersion={shell.rulesVersion}
      workspaceIds={shell.workspaceIds}
      machineNames={shell.machineNames}
      acp={shell.acp}
      enabledTargets={shell.enabledTargets}
      sidebarOpen={sidebarOpen}
      usage={shell.usage}
      palette={palette}
    >
      {children}
    </Shell>
  );
}
