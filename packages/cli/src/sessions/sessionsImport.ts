import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  IMPORT_SOURCES,
  extractImported,
  unextractedImports,
  formatImportReport,
  openDatabase,
  parseSince,
  runImport,
  withExtractLock,
  type ImportSource,
} from '@acc/db';
import { flagValues, parseArgs } from '../args.js';
import { accHome, detectMachine, resolveAccRoot, readMachine } from '../commands/engine.js';

export const IMPORT_USAGE =
  'Usage: acc sessions import [--from cursor|cursor-cli|kiro|kiro-ide|claude|codex|hermes|all] [--since <date|30d>] [--dry-run] [--with-thinking] [--json] [--extract [--no-llm] [--llm-cap kiro=10,cursor=5]]';

function machine() {
  const known = readMachine();
  if (known) return known;
  let root = process.cwd();
  try {
    root = resolveAccRoot(process.cwd());
  } catch {
    // Not inside an ACC checkout: the machine id is derived from the current folder.
  }
  return detectMachine(root);
}

function sources(values: string[]): ImportSource[] {
  if (values.length === 0 || values.includes('all')) return [...IMPORT_SOURCES];
  const bad = values.filter((value) => !IMPORT_SOURCES.includes(value as ImportSource));
  if (bad.length > 0) throw new Error(`Unknown source ${bad.join(', ')}. ${IMPORT_USAGE}`);
  return values as ImportSource[];
}

function capsOf(raw: string[]): Partial<Record<'kiro' | 'cursor', number>> {
  const caps: Partial<Record<'kiro' | 'cursor', number>> = {};
  for (const part of raw) {
    const [name, count] = part.split(/[=:]/);
    if ((name === 'kiro' || name === 'cursor') && Number.isFinite(Number(count))) caps[name] = Math.max(0, Number(count));
  }
  return caps;
}

/** `acc sessions import`: read the chat history agents keep for themselves and store it as ACC sessions (source = import). */
export async function sessionsImportCommand(args: string[]): Promise<string> {
  const parsed = parseArgs(args, ['from', 'since', 'llm-cap']);
  const home = accHome();
  const file = path.join(home, 'acc.db');
  if (!existsSync(file)) throw new Error('No ACC database yet. Run `acc init`.');
  const dryRun = parsed.flags['dry-run'] === true;
  const json = parsed.flags.json === true;
  const sinceText = flagValues(parsed, 'since')[0];
  const db = openDatabase(file);
  try {
    const report = runImport({
      db,
      accHome: home,
      machineId: machine().machineId,
      sources: sources(flagValues(parsed, 'from')),
      since: sinceText ? parseSince(sinceText) : undefined,
      dryRun,
      withThinking: parsed.flags['with-thinking'] === true,
    });
    let extraction: ReturnType<typeof extractImported> | 'busy' | null = null;
    if (parsed.flags.extract === true && !dryRun) {
      // Sessions an earlier run imported but did not get to are read now too.
      const ids = [...new Set([...report.rows.filter((row) => row.assigned).map((row) => row.id), ...unextractedImports(db)])];
      extraction =
        withExtractLock(home, () =>
          extractImported(db, ids, { accHome: home, llm: parsed.flags['no-llm'] === true ? 'off' : 'auto', caps: capsOf(flagValues(parsed, 'llm-cap')) })
        ) ?? 'busy';
    }
    if (json)
      return JSON.stringify(
        {
          ...report,
          rows: undefined,
          sessions: report.rows.length,
          extraction: extraction === 'busy' ? 'busy' : extraction && { ...extraction, runs: undefined },
        },
        null,
        2
      );
    const lines = [formatImportReport(report)];
    if (extraction === 'busy') lines.push('Memory extraction: another extraction is running; the sessions stay queued for the normal tick.');
    else if (extraction)
      lines.push(
        `Memory extraction: ${extraction.sessions} sessions read, ${extraction.skipped} skipped; rule tier +${extraction.rule.created} memories (${extraction.rule.merged} already known); LLM ${extraction.llm.calls} calls, +${extraction.llm.created}, ${extraction.llm.errors} errors, ${extraction.llm.limited} sessions left for the next day or the cap`
      );
    return lines.join('\n');
  } finally {
    db.$sqlite.close();
  }
}
