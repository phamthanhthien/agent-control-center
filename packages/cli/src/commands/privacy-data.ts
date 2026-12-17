import os from 'node:os';
import path from 'node:path';
import { assertWorkspaceId } from './guard.js';
import type { PrivacyChangeResult, PrivacyData } from '@acc/server/dashboard';
import { readTelemetryConfig, setTelemetry } from '../hooks/telemetry.js';
import { contentStatus, setWorkspaceContent } from '../sessions/content.js';
import { accHome } from './engine.js';

/** `p` with the home folder written as `~`, for display. */
export function tildify(p: string): string {
  const home = os.homedir();
  return p === home ? '~' : p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

/** Settings > Privacy: the telemetry switch and the session-content switch of every workspace. */
export function readPrivacyCore(): PrivacyData {
  let content: PrivacyData['content'] = [];
  try {
    content = contentStatus().map((row) => ({ workspace: row.workspace, on: row.state === 'on', ...row.summary }));
  } catch {
    // No database yet: nothing to switch.
  }
  return { telemetry: readTelemetryConfig().enabled, content, contentDir: tildify(path.join(accHome(), 'content')) };
}

/** Same as `acc content on|off --workspace <id>`: off keeps metadata only from now on; stored content stays until purged. */
export function setContentCore(workspaceId: string, on: boolean): PrivacyChangeResult {
  try {
    assertWorkspaceId(workspaceId);
    setWorkspaceContent(workspaceId, on ? 'on' : 'off');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not change the content switch' };
  }
}

/** Same as `acc telemetry on|off`. */
export function setTelemetryCore(on: boolean): PrivacyChangeResult {
  try {
    setTelemetry(on);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not change the telemetry switch' };
  }
}
