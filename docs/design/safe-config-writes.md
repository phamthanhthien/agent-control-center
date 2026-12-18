# Safe config writes

Version 0.1 (2026-12-18). Status: proposed, not implemented. Target release: 0.3.0. Scope: `@acc/core`, `@acc/cli`,
`@acc/hooks-runtime`, `@acc/db` and the dashboard (`apps/dashboard`).

Every path and function named here was checked against `origin/develop` at `87bca39`. Names marked **new** do not exist
yet.

---

## 1. Problem and goal

### 1.1 Problem

ACC edits files it does not own: the user-level MCP files of every agent (`~/.cursor/mcp.json`,
`~/.kiro/settings/mcp.json`, `~/.claude.json`, `~/.codex/config.toml`, Hermes `config.yaml`), hook files
(`.cursor/hooks.json`, `.kiro/hooks/*.json`, `.claude/settings*.json`, `.codex/hooks.json`) and their repo-level copies.
A bad write there costs the person every other MCP server, hook or setting in that file, sometimes without notice.

ACC already writes through a temporary file and merges instead of overwriting, but the pieces have gaps:

| Gap | Where | Effect |
| --- | --- | --- |
| At least six copies of "write temp, rename" with different temp names | `writeAtomic` (`packages/cli/src/commands/accFiles.ts`), `mcpWrite` (`packages/hooks-runtime/src/hot/mcpRepair.ts`), `writeLoopSettings` (`packages/cli/src/hooks/guard.ts`), `packages/cli/src/commands/targets.ts`, `packages/cli/src/install/ledger.ts`, `packages/core/src/config/roles-file.ts` | Fixes made to one copy do not reach the others. |
| No `fsync` of the temp file or the folder | all of the above | A power loss soon after `rename` can leave an empty or truncated file on some file systems, because the data may reach the disk after the rename. |
| The file mode is not kept | all of the above | `writeFileSync` creates the temp file with `0o666 & ~umask` (usually `0644`). A `~/.claude.json` the person keeps at `0600` becomes readable by other users after one `acc init`. |
| A symlinked config is replaced by a plain file | all of the above | `rename` onto a link replaces the link. A dotfiles setup (`~/.cursor/mcp.json -> ~/dotfiles/cursor/mcp.json`) silently forks. |
| A temp file is left behind on failure | all of the above | `<file>.<pid>.acc-tmp` stays next to the config. |
| Backup only once, ever | `backupOnce` in `packages/cli/src/commands/engine.ts` | `~/.acc/backups/<hash>-<name>.bak` holds the state before ACC's first write. A later bad write has no backup of the state just before it. There is no restore command. |
| The hook repair path makes no backup | `repairUserMcp` in `mcpRepair.ts` | Runs at every session start and rewrites user files with no copy. |
| The ACC entry is replaced whole | `mergeJsonRecords` in `packages/core/src/config/delivery.ts` | `{ ...base, ...patch }` is applied per server key, so the `agent-control-center` object is replaced. Fields the person added to it (Kiro `autoApprove`, `disabledTools`, Cursor `env`, `disabled`) are lost on every `acc init`. |
| A file that is not plain JSON aborts the run | `materialize` called from `syncUser` (`packages/cli/src/commands/userInstall.ts`) | `JSON.parse` throws on a comment or trailing comma. Only `YamlRegionConflict` is caught, so `acc init` stops half way. |
| The whole file is reformatted | `mergeJsonRecords`, `mcpRepairJson` | `JSON.stringify(parsed, null, 2)` rewrites the person's indentation and drops nothing, but the diff touches every line. |
| No check of the result | all writers | Nothing proves the new text still parses, or that the other servers survived. |
| Read, change and write race with the agent | `~/.claude.json` | Claude Code rewrites this file often (project history, settings). ACC reads it, merges, and renames over whatever Claude wrote in between. |

### 1.2 Goal

One write path for every file ACC changes outside `~/.acc`, with these guarantees:

1. **Atomic.** A reader sees the old file or the new file, never a partial one, and a crash leaves no temp file behind
   for long.
2. **Recoverable.** Before each change ACC keeps a copy of the file as it was, and `acc config restore` puts it back.
3. **Validated.** The new text parses in the file's format, passes a schema for the part ACC wrote, and still holds
   every top-level key and every other server the old text held.
4. **Minimal.** ACC changes only the keys it owns. Fields the person added inside the ACC entry are kept. A file whose
   bytes would not change is not rewritten (today's `writeAtomic` rule, kept).
5. **Honest.** A file ACC will not touch safely (unparseable, a conflict, changed under it) is reported as `manual`
   with the reason. It is never guessed at.

### 1.3 Non-goals

- Locking against other programs. Agents do not take locks on their config files, so ACC cannot either. §4.4 detects a
  concurrent write instead.
- Editing comments in JSON. A JSONC file is read and merged; its comments are kept only where §4.3 says so.
- Files under `~/.acc` (`acc.db`, `machine.yaml`). They are ACC's own and keep their current writers, apart from moving
  to the shared helper (§3).

---

## 2. What exists today and what changes

| Piece | Where | Change |
| --- | --- | --- |
| `writeAtomic(file, content): boolean` | `packages/cli/src/commands/accFiles.ts` | Becomes a thin wrapper of `writeFileSafe` (§3). Signature kept, so `engine.ts`, `hooks.ts`, `hermesHooks.ts` and `workspace.ts` callers do not change. |
| `backupOnce(file)` | `packages/cli/src/commands/engine.ts` | Replaced by `backupBeforeWrite` (§5). The old `<hash>-<name>.bak` files are kept and listed as generation 0. |
| `materialize(existing, file)` | `packages/core/src/config/delivery.ts` | Unchanged dispatch. `mergeJsonRecords` gains a deep, owner-aware merge (§4.2). |
| `mergeYamlRegion`, `mergeMarkedRegion`, `removeYamlRegion` | same file | Unchanged. They already preserve everything outside the markers. |
| `mergeHooksFile` | `packages/core/src/registry/hookfiles.ts` | Unchanged merge; its output goes through the same validation (§6). |
| `repairUserMcp` | `packages/hooks-runtime/src/hot/mcpRepair.ts` | Uses the hot-path copy of the helper (§3.3) and takes a backup. |
| `recordUserMcp` | `packages/cli/src/commands/userInstall.ts` | Also records the backup id in `config_writes` (§7). |

---

## 3. The write helper

### 3.1 Interface

```ts
// packages/core/src/fs/write-safe.ts (new)
export type ConfigFormat = 'json' | 'jsonc' | 'toml' | 'yaml' | 'text';

export interface WriteSafeOptions {
  /** Format used to check the new text before it replaces the old one. 'text' skips the parse check. */
  format: ConfigFormat;
  /**
   * The bytes the caller read before it computed `content`. When the file on disk no longer matches them,
   * the write is refused with reason 'changed-underneath' (§4.4). Omit for files ACC creates.
   */
  expected?: string | null;
  /** Extra check on the parsed new value, for example the MCP entry schema (§6). Throws to refuse. */
  validate?: (next: unknown, previous: unknown) => void;
  /** Keep a copy first (§5). Default true for files outside ACC_HOME. */
  backup?: boolean;
  /** Mode for a file that does not exist yet. Default 0o600 for user-level files, 0o644 in a repo. */
  createMode?: number;
}

export type WriteSafeResult =
  | { status: 'unchanged' }
  | { status: 'written'; backupId: string | null }
  | { status: 'refused'; reason: 'changed-underneath' | 'invalid-output' | 'lost-keys' | 'not-a-file'; detail: string };

export function writeFileSafe(file: string, content: string, options: WriteSafeOptions): WriteSafeResult;
```

`refused` is a result, not an exception, so `syncUser` and `syncRepo` (`packages/cli/src/commands/engine.ts`) can report
it as a `manual` action and continue with the next file. Programming errors (no permission to the folder, disk full)
still throw.

### 3.2 Steps

1. **Resolve links.** `realpathSync(file)` when the path is a symlink, and write to the target. The link stays a link.
   A dangling link is refused (`not-a-file`). A link whose target is outside the person's home and outside the repo is
   refused too: ACC does not follow a link into a system folder.
2. **Compare.** Read the current bytes. Equal to `content` → `unchanged`, no write, mtime untouched (today's rule).
3. **Check concurrency.** When `expected` is given and differs from the current bytes → `refused: changed-underneath`.
4. **Validate.** Parse `content` with the parser of `format`: `JSON.parse`, `parseJsonc` from
   `packages/core/src/registry/scan.ts`, or `yaml` (already a dependency of `@acc/core`). ACC has no TOML parser and
   does not add one: for `toml` the ACC region is parsed line by line the way `mcpRepairToml` does, and every byte
   outside the region must equal the old file. Run the lost-key check (§6.2) and `validate`. Any failure →
   `refused: invalid-output` or `lost-keys`; nothing is written.
5. **Back up** (§5).
6. **Write the temp file** in the same folder: `.<basename>.acc-<pid>-<random 6 hex>.tmp`, opened with `wx` and the mode
   of the existing file (`statSync(target).mode & 0o777`) or `createMode`. Write, `fsyncSync`, close.
7. **Rename** over the target. On Windows, retry `EPERM` and `EBUSY` up to 5 times with 20, 40, 80, 160 and 320 ms
   waits (an editor or antivirus holds the file).
8. **Sync the folder** (`fsyncSync` on the directory handle) on macOS and Linux. Skipped on Windows, where it is not
   supported. On macOS Node's `fsync` does not issue `F_FULLFSYNC`, so this narrows the power-loss window there
   without closing it; ACC accepts that.
9. **Clean up.** Any failure after step 6 removes the temp file in a `finally`.

Owner and group are kept by writing in place of the person's own file under their own uid; ACC never runs as root, and
`acc doctor` warns when it does.

### 3.3 Hot path copy

The hooks hot path (`packages/hooks-runtime/src/hot/`) is copied into the package (`packages/acc/pack/hot/`) and must
not import `@acc/core`. It gets `hot/writeSafe.ts` (**new**) with steps 1, 2, 4 (JSON and TOML region only), 5 (§5.3),
6 to 9. A test in `packages/hooks-runtime` compares both implementations on the same fixtures so they cannot drift.

### 3.4 Stray temp files

`acc doctor` lists `.*.acc-*.tmp` and the old `*.acc-tmp` names next to every file in §2 that are older than one
minute, and `acc doctor --fix` deletes them. The guard state folder already sweeps its own (`GUARD_TMP_TTL_MS` in
`hot/guard.ts`).

---

## 4. Merge rules

### 4.1 Ownership

ACC owns exactly:

| File kind | What ACC owns |
| --- | --- |
| JSON MCP file (`mcpServers`) | The keys of the servers it writes (`agent-control-center`, registry tool servers, library servers), and within each only the fields `command`, `args`, `url`, `type` and `env` keys it set. |
| TOML MCP file (Codex) | The region between `# >>> agent-control-center` and `# <<< agent-control-center`. |
| YAML MCP file (Hermes) | The region with the same markers under `mcp_servers:` (`mergeYamlRegion`). |
| Hook files | Entries whose command runs the ACC shim (`owned()` in `hookfiles.ts`). |
| Markdown files with `<!-- acc:begin -->` … `<!-- acc:end -->` | The region. |

### 4.2 Deep merge for JSON server entries

`mergeJsonRecords(existing, key, patch)` changes from replacing each server object to merging it:

```ts
// packages/core/src/config/delivery.ts
export function mergeJsonRecords(existing: string, key: string, patch: Record<string, unknown>, owned?: OwnedFields): string;

/** Fields ACC wrote last time per server, read from config_writes (§7). */
export type OwnedFields = Record<string, string[]>;
```

For each server in `patch`:

- A field ACC writes now is set.
- A field ACC wrote last time (in `owned`) and does not write now is removed (for example `url` after a switch to
  `command`).
- Every other field of the person's (`autoApprove`, `disabled`, `disabledTools`, `timeout`) is kept.
- `undefined` in the patch means "not set by ACC" and never deletes a field; today `JSON.stringify` drops it silently,
  which is the same, but the rule is now explicit and tested.

Without `owned` (first write, or no database) only the fields in the patch are touched.

### 4.3 Formatting and JSONC

- The indentation of the existing file (detected from its first indented line: tabs, 2 or 4 spaces) is kept. A new
  file gets 2 spaces and `\n` line endings (`registry/rules/base/line-endings.md`).
- A `.json` file that fails `JSON.parse` but parses as JSONC (comments or trailing commas) is merged with a
  position-preserving edit (`jsonc-parser` `modify` + `applyEdits`, **new** dependency, MIT, no native code), so
  comments outside the ACC entry stay. When that library cannot place the edit, the file is reported `manual`.
- A file that does not parse at all is reported `manual: not valid JSON (line L, column C)`. ACC never writes over it.

### 4.4 Concurrent writers

Every caller passes the bytes it read as `expected`. When the file changed between read and rename (Claude Code saved
`~/.claude.json` meanwhile), `writeFileSafe` refuses. `syncUser` then re-reads and retries the merge once; a second
refusal is reported `manual: the file changed while ACC was writing it, run acc init again`. The window between the
last read in step 3 and the rename is a few milliseconds; ACC accepts it, because agents give no lock to take.

---

## 5. Backups and restore

### 5.1 Layout

```
<ACC_HOME>/backups/
  index.jsonl                      # one line per backup, append-only
  <yyyy-mm-dd>/<id>-<basename>     # copy of the file before the write, mode 0600
```

`id` is a ULID in the format of `ulid()` in `packages/db/src/ids.ts`. `@acc/core` and the hot path cannot import
`@acc/db`, so each gets a ten-line copy. One `index.jsonl` line:

```json
{ "id": "01M…", "at": "2026-12-18T04:21:00Z", "path": "/Users/me/.kiro/settings/mcp.json", "sha256": "…", "bytes": 812, "by": "acc init", "reason": "user-mcp" }
```

The folder is created `0700`, every copy `0600`, because MCP files often hold tokens in `env`.

### 5.2 Retention

Per path, the last 10 backups and every backup younger than 30 days are kept; older ones are removed by the daily
prune that already runs from ingest (`autoPrune` in `packages/db/src/sessions/ingest.ts`). A backup whose `sha256`
equals the previous backup of the same path is not stored again. The old `backupOnce` files are listed as generation 0
of their path and never pruned.

### 5.3 Hot path backups

`repairUserMcp` writes a backup before each repair with the same layout, through `hot/writeSafe.ts`. It appends to
`index.jsonl` with one `appendFileSync` call per line, which is atomic for lines under `PIPE_BUF` on POSIX; a line
longer than that is not written (the backup still exists, only unindexed, and `acc config backups --rescan` finds it).

### 5.4 Restore

```sh
acc config backups [<path>] [--json]          # list, newest first
acc config restore <path> [--id <id>] [--yes] # put a backup back; asks unless --yes
acc config diff <path> [--id <id>]            # backup against the current file
```

`restore` writes through `writeFileSafe` (so the current state is itself backed up first) and then runs
`acc sync --user --dry-run` to tell the person whether ACC would change the file again. The dashboard shows the same
list on **Settings → Config files** (**new** section) with a Restore button behind the confirm dialog
(`design-system.md` §15), which names the `acc config restore` command.

---

## 6. Validation

### 6.1 Schemas

```ts
// packages/core/src/config/mcp-file-schema.ts (new)
export const mcpServerEntrySchema = z.union([
  z.looseObject({ command: z.string().min(1), args: z.array(z.string()).optional(), env: z.record(z.string(), z.string()).optional() }),
  z.looseObject({ url: z.url(), type: z.enum(['http', 'sse', 'streamable-http']).optional() }),
]);
export const mcpJsonFileSchema = z.looseObject({ mcpServers: z.record(z.string(), mcpServerEntrySchema) });
```

`looseObject` (zod 4, the version `@acc/core` uses) keeps unknown fields valid: ACC checks the shape of what it relies on, not every agent's private
settings. The schema runs on the new text of every JSON MCP file. Codex TOML and Hermes YAML regions are parsed and
their ACC table or mapping is checked with the same entry schema.

### 6.2 Lost-key check

Before writing, ACC parses the old and the new value and refuses when:

- a top-level key of the old value is missing in the new one, or
- a server key under `mcpServers` is missing and ACC did not own it (§4.1), or
- for TOML and YAML regions, any byte outside the region changed, or
- a field of a server ACC does not own changed.

This turns any future merge bug into a refused write and a test failure instead of a lost setting.

---

## 7. Data model

One **new** table records what ACC wrote outside a repo, so §4.2 knows which fields it owns and the dashboard can show
history.

```sql
CREATE TABLE IF NOT EXISTS config_writes (
  id text PRIMARY KEY NOT NULL,          -- ULID
  path text NOT NULL,                    -- absolute, after realpath
  at text NOT NULL,
  by text NOT NULL,                      -- 'acc init' | 'acc sync --user' | 'hook repair' | 'acc config restore' | …
  status text NOT NULL CHECK (status IN ('written', 'unchanged', 'refused')),
  reason text,
  backup_id text,
  owned_json text                         -- OwnedFields of this write (§4.2)
);
CREATE INDEX IF NOT EXISTS config_writes_path ON config_writes (path, at);
```

It goes into `MIGRATION` in `packages/db/src/client.ts` with `CREATE TABLE IF NOT EXISTS`, like every table there.
Writes from the hot path are not recorded in the database (the hook does not open `acc.db`); they are in
`index.jsonl` and `~/.acc/mcp-repair.log` as today.

---

## 8. Security review

| Risk | Mitigation |
| --- | --- |
| Backups copy tokens found in `env` | `0700` folder, `0600` files, same trust level as `acc.db` (README "Stability and security"). `acc config backups` prints paths, never contents. |
| A crafted symlink makes ACC write elsewhere | §3.2 step 1 refuses targets outside the home folder and the repo. |
| A temp file is readable before the rename | Created with the final mode and `wx`, in the same folder as the target. |
| A restore brings back a stale ACC entry | `restore` ends with a dry-run sync report (§5.4). |

---

## 9. Test plan

- **Unit** (`packages/core/src/fs/write-safe.test.ts`): unchanged bytes keep mtime; mode `0600` kept; symlink target
  written and link kept; dangling link refused; temp file removed when the rename throws (mocked); `expected` mismatch
  refused; invalid JSON output refused; lost top-level key refused.
- **Merge** (`packages/core/src/config/merge.test.ts`, extended): `autoApprove` inside `agent-control-center` kept;
  `url` removed after a switch to `command` only when `owned` says ACC wrote it; JSONC comments outside the entry kept;
  indentation of 4 spaces and tabs kept.
- **User install** (`packages/cli/src/commands/userInstall.test.ts`, extended): an unparseable `~/.cursor/mcp.json`
  gives a `manual` action and the other files are still written; a write between read and rename is retried once.
- **Hot path parity** (`packages/hooks-runtime/src/hot/writeSafe.test.ts`): same fixtures, same results as the core
  helper.
- **Windows** CI: rename retry on a file held open by another handle.
- **Restore** (`packages/cli/src/commands/configRestore.test.ts`, **new**): restore backs up the current file first;
  retention keeps 10 per path and drops identical copies.

All tests run with the temp `ACC_HOME` of `vitest.setup.ts`, so nothing touches the real home.

---

## 10. Rollout

| Phase | PR | Contents |
| --- | --- | --- |
| 1 | `feat(core): Add one safe write helper for config files` | `writeFileSafe`, `hot/writeSafe.ts`, the six call sites moved to it, mode and symlink handling, `fsync`, temp cleanup, doctor check for stray temp files. |
| 2 | `feat(cli): Keep a backup before each config write and add acc config restore` | `backups/` layout, `index.jsonl`, retention, `acc config backups|restore|diff`, hook repair backups. |
| 3 | `fix(core): Keep the person's fields inside ACC's MCP entries` | Deep merge with `owned`, `config_writes`, JSONC merge, indentation, schema and lost-key checks, `manual` on parse errors. |
| 4 | `feat(dashboard): Show config file history and restore` | Settings → Config files. |

`docs/features/en/privacy.md`, `troubleshooting.md` and their `vi/` copies gain the backup folder and the restore
command in phase 2.

---

## 11. Open questions

1. **`jsonc-parser` dependency.** It adds a small pure-JS dependency to the package. The alternative is to refuse JSONC
   files as `manual`. Phase 3 first checks whether Cursor and Kiro accept comments in `mcp.json` at all, and how many
   real configs have them, before deciding.
2. **Claude Code's own lock.** If Claude Code starts writing `~/.claude.json` through a lock file, ACC should honor it.
   Not the case at the time of writing.
