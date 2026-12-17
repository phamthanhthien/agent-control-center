/*
 * Payloads of the setup routes: GET /api/v1/machines, GET /api/v1/onboarding and POST /api/v1/onboarding/init.
 * This file holds types only, so browser code (apps/dashboard) can import it without pulling in Node modules.
 * The shaping lives in the CLI package, which this one cannot import; the host injects it as SetupServices.
 */

/** Facts about the machine that runs the server. Other machines are known only from their sync runs. */
export interface LocalMachineFacts {
  machineId: string;
  hostname: string;
  /** `macOS · darwin · arm64`. */
  os: string;
  /** Version of the installed acc package, or null when it cannot be read. */
  acc: string | null;
  node: string;
  /** Local time of the last write of machine.yaml (`YYYY-MM-DD HH:mm`), or null. */
  detectedOn: string | null;
}

export interface MachinesReport {
  /** `rulesVersion` of acc.config.yaml, or null when no registry is reachable. */
  rulesVersion: string | null;
  local: LocalMachineFacts | null;
  /** Ids of the registered workspaces whose folder no longer exists on this machine. */
  missingWorkspaces: string[];
}

export interface OnboardingToolRow {
  key: string;
  name: string;
  found: boolean;
  version: string;
  location: string;
  note: string;
}

export interface OnboardingReport {
  machine: { hostname: string; os: string; machineId: string; node: string; home: string } | null;
  tools: OnboardingToolRow[];
  registry: { path: string; valid: boolean; counts: string | null; version: string | null };
  workspace: { path: string; stack: string[]; summary: string | null; hasRepo: boolean };
  profiles: string[];
  defaults: { profile: string; delivery: string; content: string };
  /** Target id to whether acc.config.yaml enables it. */
  targets: Record<string, boolean>;
  dbExists: boolean;
}

export type OnboardingInitResult = { ok: true; message: string } | { ok: false; error: string };

export interface SetupServices {
  machines(): Promise<MachinesReport>;
  onboarding(): Promise<OnboardingReport>;
  /** Same as `acc init`: writes machine.yaml and creates acc.db. */
  init(): Promise<OnboardingInitResult>;
}
