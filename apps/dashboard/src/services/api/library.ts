import type {
  ApplySwitchesReport,
  AuditView,
  CorrectionsView,
  LibraryAgentsResponse,
  LibraryPromptsResponse,
  LibraryToolsResponse,
  InstallConfirmRequest,
  InstalledRow,
  InstallPreview,
  InstallResultView,
  McpData,
  RuleDetailReport,
  ShortenView,
  SkillDetailReport,
  SwitchChangeInput,
  SwitchDataPage,
  TrashRow,
  UpdateView,
  VersionsData,
} from '@acc/server-client/browser';
import { api, ApiError, unwrap } from './client';

/** GET /api/v1/library/switches: rules (whole) and one slice of the skills. `limit` 0 reads the rules only. */
export function getSwitches(offset: number, limit: number, signal?: AbortSignal): Promise<SwitchDataPage> {
  return unwrap<SwitchDataPage>(api().api.v1.library.switches.$get({ query: { offset: String(offset), limit: String(limit) } }, { init: { signal } }));
}

/** Largest slice of skills one request may ask for (the server caps it at 500). */
const SKILLS_SLICE = 500;

/** The rules and every skill (apps/web's Rules and Skills pages read all of them at once): the slices are read in turn and joined. */
export async function getAllSwitches(signal?: AbortSignal): Promise<SwitchDataPage> {
  const first = await getSwitches(0, SKILLS_SLICE, signal);
  const skills = [...first.skills];
  while (skills.length < first.skillsTotal) {
    const next = await getSwitches(skills.length, SKILLS_SLICE, signal);
    if (next.skills.length === 0) break;
    skills.push(...next.skills);
  }
  return { ...first, skills };
}

/** GET /api/v1/library/rules/:id: one rule with its raw frontmatter and body. */
export function getRuleDetail(id: string, signal?: AbortSignal): Promise<RuleDetailReport> {
  return unwrap<RuleDetailReport>(api().api.v1.library.rules[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/library/skills/:id: one skill's body and file list, loaded when its page opens. */
export function getSkillDetail(name: string, signal?: AbortSignal): Promise<SkillDetailReport> {
  return unwrap<SkillDetailReport>(api().api.v1.library.skills[':id'].$get({ param: { id: name } }, { init: { signal } }));
}

/** GET /api/v1/library/prompts */
export function getPrompts(signal?: AbortSignal): Promise<LibraryPromptsResponse> {
  return unwrap<LibraryPromptsResponse>(api().api.v1.library.prompts.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/library/agents */
export function getAgents(signal?: AbortSignal): Promise<LibraryAgentsResponse> {
  return unwrap<LibraryAgentsResponse>(api().api.v1.library.agents.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/library/tools */
export function getTools(signal?: AbortSignal): Promise<LibraryToolsResponse> {
  return unwrap<LibraryToolsResponse>(api().api.v1.library.tools.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/integrations/mcp: MCP servers, hooks and lint. */
export function getMcp(signal?: AbortSignal): Promise<McpData> {
  return unwrap<McpData>(api().api.v1.integrations.mcp.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/library/switches: validate the batch, write it in one transaction, sync the workspaces it touched. */
export async function postSwitches(changes: SwitchChangeInput[]): Promise<AppliedSwitches> {
  const response = await api().api.v1.library.switches.$post(undefined, {
    init: { body: JSON.stringify(changes), headers: { 'content-type': 'application/json' } },
  });
  if (response.status === 422) {
    // A rejected batch writes nothing; the server says why, one line per problem.
    const body = (await response.json()) as { errors?: string[] };
    throw new ApiError(422, 'rejected', (body.errors ?? []).join(' ') || 'The changes were rejected');
  }
  return unwrap<AppliedSwitches>(Promise.resolve(response));
}

export type AppliedSwitches = Extract<ApplySwitchesReport, { ok: true }>;

const JSON_HEADERS = { 'content-type': 'application/json' };

/** The reason of a 422 (the service refused) as an ApiError, so the page can say why; other failures go through `unwrap`. */
async function writeResult<T>(response: Response): Promise<T> {
  if (response.status === 422) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(422, 'rejected', body?.error ?? 'The change was rejected');
  }
  return unwrap<T>(Promise.resolve(response));
}

/** GET /api/v1/library/installed: what quick install put in the library. */
export async function getInstalled(signal?: AbortSignal): Promise<InstalledRow[]> {
  return (await unwrap<{ rows: InstalledRow[] }>(api().api.v1.library.installed.$get(undefined, { init: { signal } }))).rows;
}

/** POST /api/v1/library/installed/check: ask the sources for newer versions. Resolves how many items have one. */
export async function postCheckUpdates(force: boolean): Promise<number> {
  const response = await api().api.v1.library.installed.check.$post(undefined, { init: { body: JSON.stringify({ force }), headers: JSON_HEADERS } });
  return (await writeResult<{ updates: number }>(response)).updates;
}

/** POST /api/v1/library/installed/update/plan: the diff of an update. Nothing is written until it is applied. */
export async function postPlanUpdate(key: string): Promise<UpdateView> {
  const response = await api().api.v1.library.installed.update.plan.$post(undefined, { init: { body: JSON.stringify({ key }), headers: JSON_HEADERS } });
  return (await writeResult<{ update: UpdateView }>(response)).update;
}

/** POST /api/v1/library/installed/update/apply: apply the update the token previewed. */
export async function postApplyUpdate(token: string): Promise<string> {
  const response = await api().api.v1.library.installed.update.apply.$post(undefined, { init: { body: JSON.stringify({ token }), headers: JSON_HEADERS } });
  return (await writeResult<{ key: string }>(response)).key;
}

/** POST /api/v1/library/installed/remove: move an installed item to the trash. */
export async function postUninstall(key: string): Promise<string> {
  const response = await api().api.v1.library.installed.remove.$post(undefined, { init: { body: JSON.stringify({ key }), headers: JSON_HEADERS } });
  return (await writeResult<{ key: string }>(response)).key;
}

/** GET /api/v1/library/trash: removed, replaced and updated items that can still be put back. */
export async function getTrash(signal?: AbortSignal): Promise<TrashRow[]> {
  return (await unwrap<{ items: TrashRow[] }>(api().api.v1.library.trash.$get(undefined, { init: { signal } }))).items;
}

/** POST /api/v1/library/trash/restore */
export async function postRestore(id: string): Promise<string> {
  const response = await api().api.v1.library.trash.restore.$post(undefined, { init: { body: JSON.stringify({ id }), headers: JSON_HEADERS } });
  return (await writeResult<{ key: string }>(response)).key;
}

/** POST /api/v1/library/trash/purge: delete the whole trash for good. */
export async function postPurgeTrash(): Promise<void> {
  await writeResult<{ ok: true }>(await api().api.v1.library.trash.purge.$post());
}

/** GET /api/v1/library/versions: rule set releases and where each version is deployed. */
export function getVersions(signal?: AbortSignal): Promise<VersionsData> {
  return unwrap<VersionsData>(api().api.v1.library.versions.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/install/prepare: read a link or upload and return the preview. Nothing is installed. */
export async function postInstallPrepare(form: FormData): Promise<InstallPreview> {
  const response = await api().api.v1.install.prepare.$post(undefined, { init: { body: form } });
  if (response.status === 413) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(413, 'rejected', body?.error ?? 'That is larger than 64 MB.');
  }
  return (await writeResult<{ preview: InstallPreview }>(response)).preview;
}

/** POST /api/v1/install/confirm: install what the prepare token staged. */
export async function postInstallConfirm(token: string, request: InstallConfirmRequest): Promise<InstallResultView> {
  const response = await api().api.v1.install.confirm.$post(undefined, {
    init: { body: JSON.stringify({ token, ...request }), headers: JSON_HEADERS },
  });
  return (await writeResult<{ result: InstallResultView }>(response)).result;
}

/*
 * The rules audit (Library > Rules > Audit). A read answers the view; a write answers { status: 'ok', ... } or, when the
 * service refused, { status: 'failed', message } with a 200, which is thrown here as an ApiError so the page can say why.
 */

/** GET /api/v1/library/rules/audit: the findings the last audit stored. workspace null is the global audit. */
export function getAudit(workspace: string | null, rule: string | undefined, signal?: AbortSignal): Promise<AuditView> {
  return unwrap<AuditView>(api().api.v1.library.rules.audit.$get({ query: { workspace: workspace ?? '', ...(rule ? { rule } : {}) } }, { init: { signal } }));
}

/** GET /api/v1/library/rules/corrections: what people corrected agents on, newest first, with the count per rule. */
export function getCorrections(workspace: string | null, rule: string | undefined, signal?: AbortSignal): Promise<CorrectionsView> {
  return unwrap<CorrectionsView>(
    api().api.v1.library.rules.corrections.$get({ query: { ...(workspace ? { workspace } : {}), ...(rule ? { rule } : {}) } }, { init: { signal } })
  );
}

async function auditWrite<T>(response: Response): Promise<T> {
  const body = await unwrap<{ status: 'ok' | 'failed'; message?: string } & T>(Promise.resolve(response));
  if (body.status === 'failed') throw new ApiError(422, 'rejected', body.message ?? 'The change was rejected');
  return body;
}

/** POST /api/v1/library/rules/audit/run: run the audit like acc rules audit and store the findings. */
export async function postAuditRun(workspace: string | null, rule?: string, resolve?: boolean): Promise<AuditView> {
  const response = await api().api.v1.library.rules.audit.run.$post(undefined, {
    init: { body: JSON.stringify({ workspace, ...(resolve ? { resolve } : {}), ...(rule ? { rule } : {}) }), headers: JSON_HEADERS },
  });
  return (await auditWrite<{ view: AuditView }>(response)).view;
}

/** POST /api/v1/library/rules/audit/dismiss */
export async function postAuditDismiss(statementId: string, workspace: string | null): Promise<void> {
  const response = await api().api.v1.library.rules.audit.dismiss.$post(undefined, {
    init: { body: JSON.stringify({ statementId, workspace }), headers: JSON_HEADERS },
  });
  await auditWrite<object>(response);
}

/** POST /api/v1/library/rules/audit/on-demand: the budget action acc budget on-demand rule <id> --workspace <ws>. */
export async function postAuditOnDemand(rule: string, workspace: string): Promise<string> {
  const response = await api().api.v1.library.rules.audit['on-demand'].$post(undefined, {
    init: { body: JSON.stringify({ rule, workspace }), headers: JSON_HEADERS },
  });
  return (await auditWrite<{ message: string }>(response)).message;
}

/** POST /api/v1/library/rules/audit/shorten: cut a statement out of a project rule. apply: false only previews the cut. */
export async function postAuditShorten(input: { rule: string; statementId: string; workspace: string; apply: boolean }): Promise<ShortenView> {
  const response = await api().api.v1.library.rules.audit.shorten.$post(undefined, { init: { body: JSON.stringify(input), headers: JSON_HEADERS } });
  return (await auditWrite<{ shorten: ShortenView }>(response)).shorten;
}
