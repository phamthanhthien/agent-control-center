'use server';

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { listRepoFiles } from '@acc/acp';
import { closeDatabase, openDatabase } from '@acc/db';
import { assertLocalRequest } from '@/lib/server/local';

/** Files of the folder a session works in, for the `@` menu of the message box. Names only, never contents. */
const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; files: string[] }>();

export async function listMentionFiles(sessionId: string, query: string): Promise<string[]> {
  try {
    await assertLocalRequest();
    if (!/^[\w-]{1,64}$/.test(sessionId) || typeof query !== 'string' || query.length > 200) return [];
    const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
    if (!existsSync(file)) return [];
    const db = openDatabase(file);
    let cwd: string | null = null;
    try {
      cwd =
        (
          db.$sqlite.prepare("SELECT origin_path AS cwd FROM agent_sessions WHERE id = ? AND source = 'acp'").get(sessionId) as
            { cwd: string | null } | undefined
        )?.cwd ?? null;
    } finally {
      closeDatabase(db);
    }
    if (!cwd || !existsSync(cwd)) return [];
    const hit = cache.get(cwd);
    const files = hit && Date.now() - hit.at < CACHE_MS ? hit.files : await listRepoFiles(cwd);
    if (!hit || hit.files !== files) cache.set(cwd, { at: Date.now(), files });
    const q = query.toLowerCase();
    const matches = q ? files.filter((name) => name.toLowerCase().includes(q)) : files;
    return matches.slice(0, 200);
  } catch {
    return [];
  }
}
