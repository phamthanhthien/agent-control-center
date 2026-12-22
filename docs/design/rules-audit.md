# Rules audit

Version 0.1 (2026-12-18). Status: proposed, not implemented. Target release: 0.3.0. Scope: `@acc/core`, `@acc/db`,
`@acc/mcp`, `@acc/cli`, `@acc/server` and the dashboard (`apps/dashboard`).

Every path and function named here was checked against `origin/develop` at `87bca39`. Names marked **new** do not exist
yet.

---

## 1. Problem and goal

### 1.1 Problem

A rule written in prose is a request. The agent may skip it, forget it after a context compaction, or read it
differently. Each always-on rule also costs tokens in every session (`measureBudget`, `packages/cli/src/budget/`).
Many rules describe something a machine could check instead:

| Rule text (today) | Where | A check that would hold it |
| --- | --- | --- |
| "Always write `\n` line endings … Hash them after converting CRLF to LF." | `registry/rules/base/line-endings.md` | `.gitattributes` `* text=auto eol=lf`, Prettier `endOfLine: "lf"`, and a unit test that hashes a CRLF fixture. |
| "Never `git add -A`, `--no-verify`…" | task prompts and repo guidance | A `pre-commit` hook or the ACC loop guard family (`GuardHookOptions` in `packages/core/src/registry/events.ts`). |
| "Do not import across feature folders" | `apps/web` (the README says ESLint enforces it) | Already a lint rule: the prose can go. |

ACC has the inputs to find these but does not use them for this:

- the rules themselves: registry, library and project rules (`loadRegistry`, `loadProjectRules` in
  `packages/core/src/config/load.ts`), and the repo's own guidance files (`existingGuidance` from `scanWorkspace` in
  `packages/core/src/registry/scan.ts`);
- what the repo already enforces: `RepoFacts.eslint`, `prettier`, `tsconfigs` (with `strict`), `root.scripts` and
  `packages[].tooling` from the same scan;
- what went wrong in sessions: memories of type `fix` and `convention` (`packages/db/src/memory/`), and explicit notes
  found by `detectExplicit` (`packages/db/src/memory/extract/rules.ts`).

What is missing is a signal that a person **corrected** an agent for breaking a rule, and a view that turns rules plus
corrections into concrete check suggestions.

### 1.2 Goal

1. **`/correct`.** A way for the person to tell the agent "that was wrong, this is right" that ACC records as a
   structured correction, tied to the rule it concerns when there is one.
2. **Audit.** For each rule statement, a verdict and, where possible, a concrete suggestion: a lint rule, a type check
   setting, a test, a formatter setting, a hook or a CI step, with the exact file and snippet.
3. **Close the loop.** When the check exists, ACC sees it in the repo and suggests shortening the prose rule or loading
   it on demand, which cuts session-start tokens.
4. **Audit UI** in Library → Rules.

### 1.3 Non-goals

- Editing the person's ESLint, TypeScript or test files automatically. ACC suggests and can hand the change to an
  agent (§6.3); it never writes those files itself.
- Running repo code to read a config. A JavaScript ESLint config is read by file name only, as `eslintFacts` does
  today, unless the person allows `--resolve` (§4.3).
- Judging whether a rule is a good rule.

---

## 2. Corrections

### 2.1 How a correction enters ACC

| Path | Agents | What happens |
| --- | --- | --- |
| MCP prompt `correct` (**new**, `registry/prompts/correct.md`) | Every agent that lists MCP prompts as slash commands (Claude Code shows it as `/mcp__agent-control-center__correct`, Cursor and Kiro list MCP prompts too) | The prompt tells the agent to restate the mistake and the right behavior in one sentence each and call `record_correction`. |
| Tool `record_correction` (**new**) | All, through the ACC MCP server | Stores the correction (§2.2). The agent may also call it on its own when the person says "no, that is wrong because …". |
| Text detection | Sessions with content recording on (`acc content on`) | `detectCorrections` (**new**, next to `detectExplicit`) finds prompts that start with `/correct`, `correction:`, `sửa lại:` or `sai rồi` and stores them with `method = 'detected'`. |

Registry prompts are already registered as MCP prompts at server start (`createServer` in
`packages/mcp/src/server.ts`), so the first path needs no adapter change.

### 2.2 `record_correction`

```ts
tool(
  'record_correction',
  {
    description:
      'Record that the person corrected you: what you did, what is right instead, and the rule id if a rule covers it. One sentence each, no secrets or code longer than one line.',
    inputSchema: {
      wrong: z.string().max(300),
      right: z.string().max(300),
      ruleId: z.string().optional(),
      paths: z.array(z.string()).max(10).optional(),
    },
  },
  …
);
// → { id, matchedRules: { id, title, score }[] }
```

Text goes through the same cleaning as memories before it is stored (`<private>` blocks removed, then `redactText`
from `@acc/hooks-runtime`, as in `packages/db/src/memory/text.ts`). When `ruleId` is missing or unknown, ACC
matches the text against rule statements (§3.1) with the registry search index (`registry_fts` through
`searchRegistryIndex` in `packages/db/src/registry/search.ts`, hits filtered to kind `rule`) and returns the top
three, so the agent can say "this falls under rule X". FTS5 finds the candidates; the score is the share of the
correction's keywords that appear in the rule (0 to 1), because FTS5 `rank` is not comparable across queries.

### 2.3 Table

```sql
CREATE TABLE IF NOT EXISTS rule_corrections (
  id text PRIMARY KEY NOT NULL,
  workspace_id text,                 -- null when the session had no workspace
  session_id text,
  rule_id text,                      -- given or best match with score >= 0.5
  statement_id text,                 -- §3.1, when the match is to one statement
  wrong text NOT NULL,
  right text NOT NULL,
  paths_json text,
  method text NOT NULL CHECK (method IN ('tool', 'prompt', 'detected')),
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS rule_corrections_rule ON rule_corrections (rule_id, created_at);
```

Retention follows session content retention (`retentionDays` in `IngestOptions`). `acc workspace delete` and
`acc workspace merge` (`packages/db/src/registry/merge.ts`) handle the table like memories.

---

## 3. Audit

### 3.1 Statements

A rule body is split into statements: each list item, and each paragraph outside a list, after
`splitFrontmatter` (`packages/core/src/config/frontmatter.ts`). A statement id is
`<rule id>#<sha256 of the normalized text, 10 characters>`, so it survives reordering and changes when the text
changes. Headings and code blocks are context, not statements.

### 3.2 Verdicts

```ts
// packages/core/src/audit/types.ts (new)
export type Verdict =
  | 'enforced'          // the repo already checks it: the prose can go or be shortened
  | 'enforceable'       // a check can hold it: see suggestion
  | 'partly'            // a check covers part of it; the rest stays prose
  | 'prose'             // judgment, style or process a tool cannot check
  | 'conflict';         // the repo config contradicts it (Prettier endOfLine "crlf" against an LF rule)

export type CheckKind = 'lint' | 'types' | 'test' | 'format' | 'git' | 'hook' | 'ci' | 'acc-guard';

export interface Suggestion {
  kind: CheckKind;
  /** The tool and setting, for example "@typescript-eslint/no-explicit-any: error". */
  title: string;
  /** Repo-relative file to change, for example ".gitattributes" or "eslint.config.mjs". */
  file: string;
  /** Text to add, in the file's own syntax. Never applied by ACC (§1.3). */
  snippet: string;
  /** Command that proves the check works once added, for example "pnpm lint". */
  verify?: string;
  /** Packages the check needs that RepoFacts does not list. */
  needs?: string[];
}

export interface Finding {
  statementId: string;
  ruleId: string;
  workspaceId: string | null;
  text: string;
  verdict: Verdict;
  suggestions: Suggestion[];
  /** Why: the RepoFacts keys or catalog entry that decided it. */
  basis: string[];
  corrections: number;
  source: 'catalog' | 'llm';
  confidence: number;
}
```

### 3.3 Catalog (no LLM)

`packages/core/src/audit/catalog.ts` (**new**) is a list of entries. Each has matchers over the normalized statement
(lowercase, accents folded like `registry_fts`, English and Vietnamese phrasings), a check against `RepoFacts`, and a
suggestion builder.

| Entry | Matches (examples) | Enforced when (`RepoFacts`) | Suggestion |
| --- | --- | --- | --- |
| `lf-line-endings` | "line endings", "LF", "CRLF", "xuống dòng" | a `.gitattributes` with `eol=lf` (`RepoFacts.gitattributes`, **new**: the non-comment lines of the root file) and Prettier `endOfLine` unset or `lf` | `.gitattributes`, Prettier option |
| `no-explicit-any` | "no any", "không dùng any" | ESLint JSON options list the rule | ESLint rule |
| `ts-strict` | "strict mode", "strict null" | every `tsconfigs[].strict === true` | `compilerOptions.strict` |
| `no-console` | "console.log" | ESLint lists `no-console` | ESLint rule |
| `restricted-imports` | "do not import X from Y", "import qua" | ESLint lists `no-restricted-imports` or `import/no-restricted-paths` | ESLint rule with the paths from the text |
| `package-manager` | "use pnpm", "dùng pnpm" | `packageManager` set | `packageManager` field and `only-allow` preinstall |
| `conventional-commits` | "Conventional Commits" | `tooling` has commitlint | `commitlint` config and a `commit-msg` hook |
| `no-verify` | "--no-verify", "git add -A" | a matching pre-commit or server-side check | ACC guard proposal (`acc-guard`, phase 4) |
| `tests-required` | "add a test", "phải có test" | a `test` script exists (the verdict is `partly`: a test script runs tests, nothing in the facts says a change needs one) | CI step that fails when `src` changes without a `*.test.*` change |
| `comment-language` | "comments in English" | never | `prose` (a lint plugin cannot judge language reliably) |

Entries are data plus small functions, tested one by one, and adding one does not touch the engine. A statement that
no entry matches is `prose` with confidence 0 until the LLM step (§3.4) looks at it.

### 3.4 LLM step (optional)

`acc rules audit --llm` sends the unmatched statements, the compact `RepoFacts` (no file contents) and the correction
counts to an agent CLI, the same way `acc memory review` does (`packages/cli/src/memory/memoryReview.ts`,
`packages/db/src/memory/extract/llm.ts`): one prompt, a JSON answer, `scrub()` on the output, a zod schema for
`Finding[]`, and confidence capped at `LLM_CONFIDENCE_CAP` (0.7). Findings from it are marked `source: 'llm'` and never
`enforced` (only facts can prove that). It is never run automatically.

### 3.5 Ranking

Findings are ordered by:

1. `conflict` first;
2. corrections in the last 30 days (a rule people keep correcting is the best candidate for a check);
3. `enforceable` before `partly` before `enforced` before `prose`;
4. the token cost of the rule from the budget report (moving a long always-on rule to a check saves the most).

### 3.6 Stored results

```sql
CREATE TABLE IF NOT EXISTS rule_audit_findings (
  statement_id text NOT NULL,
  workspace_id text NOT NULL,        -- '' for the global audit
  rule_id text NOT NULL,
  verdict text NOT NULL,
  finding_json text NOT NULL,        -- Finding
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'dismissed', 'done')),
  facts_hash text NOT NULL,          -- RepoFacts hash the verdict was computed from
  updated_at text NOT NULL,
  PRIMARY KEY (statement_id, workspace_id)
);
```

A re-run replaces `open` findings and keeps `dismissed` ones while the statement id and `facts_hash` are the same.
`accepted` moves to `done` by itself when a later scan finds the check (`verdict` becomes `enforced`).

---

## 4. Running the audit

### 4.1 CLI

```sh
acc rules audit [<workspace>] [--rule <id>] [--llm] [--resolve] [--json]
acc rules audit dismiss <statement-id> [--workspace <id>]
acc rules corrections [--workspace <id>] [--rule <id>] [--since 30d] [--json]
```

Without a workspace the audit covers registry and library rules against no repo facts, so verdicts are `enforceable`
or `prose` only. With a workspace it uses `scanWorkspace(repo, id)`, the rules that workspace receives (after switches,
`project_only` and on-demand choices), and that workspace's corrections.

### 4.2 When it runs

On demand only (CLI, dashboard button, MCP prompt). `acc doctor` adds one line when a workspace has a rule with three
or more corrections in 30 days and no audit since: `rule line-endings was corrected 3 times: acc rules audit acc`.

### 4.3 Reading ESLint configs

JSON configs and `package.json#eslintConfig` are read as today. A flat config (`eslint.config.*`) is code. With
`--resolve` (or the dashboard checkbox "Run ESLint to read its config", off by default) ACC runs the repo's own
`eslint --print-config <a source file>` with the repo's package manager, a 30 s timeout and no network flags, and reads
the rule list from it. Without it, rule checks against a flat config give `partly` with the basis "flat config not
read".

---

## 5. Closing the loop

When a finding is `enforced`, the audit suggests one of:

- **Shorten the rule**: remove the statement from the rule body and add `enforcedBy:` (**new** optional frontmatter
  field of `ruleFrontmatterSchema` in `packages/core/src/config/schema.ts`, a list of `{ kind, ref }`) so readers see
  where it went.
- **Load on demand**: the existing budget action (`acc budget on-demand`, `BudgetAction` in
  `packages/cli/src/budget/service.ts`) for a rule all of whose statements are enforced.

`acc lint` warns when an `enforcedBy` entry no longer matches the repo facts (the check was removed), so prose that was
removed is not silently lost.

---

## 6. Dashboard

### 6.1 Where

A new **Audit** tab on Library → Rules (`apps/dashboard/src/routes/library/rules/index.tsx`,
`features/library/pages/RulesPage.tsx`) with a workspace picker, and an **Audit** section on each rule page
(`routes/library/rules/$id.tsx`, `RulePage.tsx`) listing its statements and verdicts.

### 6.2 Layout

- A summary row: counts per verdict and the estimated tokens that `enforced` statements still cost.
- One row per finding: statement text, verdict chip (status colors of `design-system.md` §2.4), corrections count,
  suggestion title. Expanding a row shows the snippet with a copy button, the `verify` command and the basis.
- Corrections list per rule with session links to the Sessions detail page.

### 6.3 Actions

| Action | Effect | Confirm dialog shows |
| --- | --- | --- |
| Dismiss | `status = 'dismissed'` | `acc rules audit dismiss <id>` |
| Hand to agent | Starts an Agents page session in the workspace with a prompt built from the finding (file, snippet, verify command), `workspace: 'worktree'` | the agent and the prompt |
| Shorten rule | For registry and library rules: opens the rule editor when authoring exists; until then shows the diff to apply by hand. For project rules: writes the file under `<ACC_HOME>/project/<id>/` | the diff |
| Load on demand | The budget action | `acc budget on-demand rule <id> --workspace <ws>` |

### 6.4 Server routes

`GET /api/v1/library/rules/audit?workspace=`, `POST /api/v1/library/rules/audit/run`,
`POST /api/v1/library/rules/audit/dismiss`, `GET /api/v1/library/rules/corrections` (**new**), in the style of the
existing `/api/v1/library/*` routes in `packages/server/src/`. The run route is a write action and follows the same
`127.0.0.1` and origin checks as the other writes (`isAllowedOrigin` in `packages/server/src/security.ts`).

---

## 7. Privacy and security

- `record_correction` stores two short sentences and paths, redacted like memories. Text detection only runs when
  session content recording is on.
- The audit sends nothing anywhere unless `--llm` is used; then it sends statements and facts, never file contents.
- `--resolve` runs repo code (the ESLint config), so it is opt-in per run and says so.
- ACC never writes the repo's lint, type or test files; "Hand to agent" goes through the normal approval cards.

---

## 8. Test plan

- **Statements** (`packages/core/src/audit/statements.test.ts`): ids stable across reordering, changed by an edit,
  code blocks skipped.
- **Catalog** (`catalog.test.ts`): each entry with an English and a Vietnamese phrasing, an `enforced` repo fixture, an
  `enforceable` one and a `conflict` one (Prettier `endOfLine: crlf`).
- **Corrections** (`packages/mcp/src/server.test.ts`, `packages/db/src/memory/extract/extract.test.ts`): the tool
  stores and matches a rule; detection finds `/correct` and `sửa lại:` and ignores them inside code fences.
- **LLM step**: invalid JSON answers are dropped; confidence capped; never `enforced`.
- **Fixture**: running `acc rules audit` on this repo marks `line-endings` as `partly`: the root `.gitattributes`
  already holds `* text=auto eol=lf`, and the second half ("hash them after converting CRLF to LF") gets a `test`
  suggestion.

---

## 9. Rollout

| Phase | PR | Contents |
| --- | --- | --- |
| 1 | `feat(mcp): Record corrections with /correct` | `correct` prompt, `record_correction`, `rule_corrections`, text detection, `acc rules corrections`. |
| 2 | `feat(core): Audit rule statements against repo facts` | Statements, catalog, verdicts, `rule_audit_findings`, `acc rules audit`, doctor hint. |
| 3 | `feat(dashboard): Add the rules audit view` | Audit tab, rule page section, routes, actions except Shorten for registry rules. |
| 4 | `feat(core): Track enforced rules` | `enforcedBy`, lint warning, on-demand suggestion, `--llm`, `--resolve`. |

`docs/features/en/library.md`, `memory.md` and their `vi/` copies are updated in phases 1 and 3.

---

## 10. Open questions

1. **Client support for MCP prompts as slash commands.** Claude Code and Cursor list them; Kiro CLI and Codex have to be
   probed in phase 1. Where they are missing, text detection and the agent calling `record_correction` by itself are
   the fallback.
2. **Corrections and memory.** A correction with no matching rule is close to a `convention` memory. Phase 1 stores it
   only as a correction; whether to also propose a memory (through the existing review queue) is decided after a month
   of data.
