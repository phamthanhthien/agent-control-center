import type { InstallConfirmRequest, InstallPrepareInput, InstallPreview, InstallResultView, InstallServices, PackageResult } from '@acc/server/dashboard';
import { buildPreview, installPrepared, prepareInstall } from '../install/service.js';
import { createInstallStaging } from './install-staging.js';

export { createInstallStaging } from './install-staging.js';

/*
 * Library Quick install for the dashboard server: prepare stages what was read; confirm installs what that preview saw.
 * Mirrors apps/web features/library/server/{install-staging,install-actions}.ts and /api/install/prepare.
 */

function failure(error: unknown, fallback: string): { ok: false; error: string } {
  return { ok: false, error: error instanceof Error && error.message ? error.message : fallback };
}

function toCliInput(input: InstallPrepareInput): { text: string } | { files: { name: string; data: Buffer }[] } {
  if ('files' in input) {
    return { files: input.files.map((file) => ({ name: file.name, data: Buffer.from(file.data) })) };
  }
  return { text: input.text };
}

function asPreview(preview: ReturnType<typeof buildPreview>): InstallPreview {
  return preview as InstallPreview;
}

/** The InstallServices of the local server, backed by the quick-install ledger in ACC_HOME. */
export function createInstallServices(): InstallServices {
  const staging = createInstallStaging();
  return {
    prepare: async (input): Promise<PackageResult<{ preview: InstallPreview }>> => {
      try {
        const prepared = await prepareInstall(toCliInput(input));
        staging.put(prepared.token, prepared);
        return { ok: true, preview: asPreview(buildPreview(prepared)) };
      } catch (error) {
        return failure(error, 'Could not read it');
      }
    },
    confirm: async (token, request: InstallConfirmRequest): Promise<PackageResult<{ result: InstallResultView }>> => {
      try {
        const prepared = staging.take(token);
        if (!prepared) return { ok: false, error: 'The preview expired. Paste the link again.' };
        const result = await installPrepared(prepared, request);
        staging.drop(token);
        return {
          ok: true,
          result: {
            installed: result.installed.map((row) => ({ key: row.key, kind: row.kind, id: row.id, replaced: row.replaced })),
            scope: result.scope,
            loadMode: result.loadMode,
            messages: result.messages,
          },
        };
      } catch (error) {
        return failure(error, 'Could not install');
      }
    },
  };
}
