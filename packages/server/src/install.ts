/*
 * Library Quick install of the dashboard. Types only here so browser code can import them without Node modules;
 * the CLI host injects InstallServices (prepare stages a preview; confirm installs what that preview read).
 */

import { ITEM_KEY, type InstallKind, type PackageResult, type PackageSource } from './packages.js';

/** Total size of a prepare upload the route accepts (matches apps/web /api/install/prepare). */
export const INSTALL_MAX_BODY_BYTES = 70 * 1024 * 1024;

/** Token of a staged install preview (16 hex chars). */
export const INSTALL_TOKEN = /^[0-9a-f]{16}$/;

export interface InstallClash {
  kind: InstallKind;
  id: string;
  where: 'registry' | 'library' | 'project';
  installed: boolean;
  suggestion: string;
}

export interface InstallSafety {
  commands: { server: string; line: string }[];
  scripts: { item: string; path: string }[];
  urls: string[];
  envNames: string[];
}

export interface InstallPreviewItem {
  key: string;
  kind: InstallKind;
  id: string;
  title: string;
  description: string;
  files: { path: string; bytes: number }[];
  tokens: number;
  tokensExtra: number;
  dropped: string[];
  warnings: string[];
  adapters: string[];
  clash: InstallClash | null;
  scopable: boolean;
  command?: string;
}

/** What the prepare step returns: nothing is written until confirm. */
export interface InstallPreview {
  token: string;
  source: PackageSource & { hash?: string };
  items: InstallPreviewItem[];
  safety: InstallSafety;
  notes: string[];
  workspaces: { id: string; path: string }[];
}

/** Confirm body: which items, where they apply, and how name clashes are settled. */
export interface InstallConfirmRequest {
  select: string[];
  scope: 'global' | string[];
  loadMode: 'always' | 'on-demand';
  renames: Record<string, string>;
  replace: string[];
  confirmReplace: boolean;
}

export interface InstallResultView {
  installed: { key: string; kind: InstallKind; id: string; replaced: boolean }[];
  scope: { type: 'global' } | { type: 'workspaces'; ids: string[] };
  loadMode: 'always' | 'on-demand';
  messages: string[];
}

/** Pasted text, or uploaded files with relative paths (buffers already read from the multipart body). */
export type InstallPrepareInput = { text: string } | { files: { name: string; data: Uint8Array }[] };

/** Quick-install writers the host injects. */
export interface InstallServices {
  /** Read a link, MCP JSON or upload and stage a preview. Nothing is installed. */
  prepare(input: InstallPrepareInput): Promise<PackageResult<{ preview: InstallPreview }>>;
  /** Install what the preview with this token read. Needs confirmReplace when something is replaced. */
  confirm(token: string, request: InstallConfirmRequest): Promise<PackageResult<{ result: InstallResultView }>>;
}

const SELECT_MAX = 500;
const RENAME_MAX = 80;
const WORKSPACE_ID_MAX = 120;
const WORKSPACE_MAX = 200;
const TEXT_MAX = 20_000;

/** Multipart form of POST /install/prepare: either `text`, or paired `file` + `path` entries. */
export async function readPrepareForm(form: FormData): Promise<InstallPrepareInput | { error: string }> {
  // FormDataEntryValue is `string | File`; avoid a File type-predicate (Node vs undici File clash under tsc).
  const files = form.getAll('file').filter((item) => typeof item !== 'string') as Blob[];
  const paths = form.getAll('path').map(String);
  if (files.length > 0) {
    const out: { name: string; data: Uint8Array }[] = [];
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      const name = paths[index] || (file instanceof File ? file.name : `file-${index}`);
      out.push({ name, data: new Uint8Array(await file.arrayBuffer()) });
    }
    return { files: out };
  }
  const text = form.get('text');
  return { text: typeof text === 'string' ? text.slice(0, TEXT_MAX) : '' };
}

/** A confirm body, or null when any field is malformed. */
export function parseConfirmRequest(raw: unknown): (InstallConfirmRequest & { token: string }) | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.token !== 'string' || !INSTALL_TOKEN.test(body.token)) return null;
  if (!Array.isArray(body.select) || body.select.length > SELECT_MAX || body.select.some((item) => typeof item !== 'string' || !ITEM_KEY.test(item))) {
    return null;
  }
  let scope: 'global' | string[];
  if (body.scope === 'global') scope = 'global';
  else if (
    Array.isArray(body.scope) &&
    body.scope.length >= 1 &&
    body.scope.length <= WORKSPACE_MAX &&
    body.scope.every((id) => typeof id === 'string' && id.length >= 1 && id.length <= WORKSPACE_ID_MAX)
  ) {
    scope = body.scope as string[];
  } else return null;
  if (body.loadMode !== 'always' && body.loadMode !== 'on-demand') return null;
  const renames: Record<string, string> = {};
  if (body.renames !== undefined) {
    if (!body.renames || typeof body.renames !== 'object' || Array.isArray(body.renames)) return null;
    for (const [key, value] of Object.entries(body.renames as Record<string, unknown>)) {
      if (!ITEM_KEY.test(key) || typeof value !== 'string' || value.length > RENAME_MAX) return null;
      renames[key] = value;
    }
  }
  if (
    body.replace !== undefined &&
    (!Array.isArray(body.replace) || body.replace.length > SELECT_MAX || body.replace.some((item) => typeof item !== 'string' || !ITEM_KEY.test(item)))
  ) {
    return null;
  }
  if (body.confirmReplace !== undefined && typeof body.confirmReplace !== 'boolean') return null;
  return {
    token: body.token,
    select: body.select as string[],
    scope,
    loadMode: body.loadMode,
    renames,
    replace: (body.replace as string[] | undefined) ?? [],
    confirmReplace: body.confirmReplace === true,
  };
}
