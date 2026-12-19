import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addCorrection, closeDatabase, listFindings, openDatabase } from '@acc/db';
import { lintRegistry, scanWorkspace } from '@acc/core';
import { resolveLint, reviewUnmatched } from './audit-options.js';
import { parseArgs } from '../args.js';
import { doctorChecks } from '../doctor/doctorChecks.js';
import { run } from '../index.js';
import { formatAudit, rulesAudit, rulesAuditCommand } from './rules-audit.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-19T09:00:00.000Z');
const VALUE_FLAGS = ['workspace', 'rule', 'since', 'limit'];
const args = (...argv: string[]) => parseArgs(['audit', ...argv], VALUE_FLAGS);

const LINE_ENDINGS =
  '---\nid: line-endings\ntitle: Write files with LF\nactivation: always\ncritical: false\ntags: []\npriority: 10\n---\nAlways write `\\n` line endings in files ACC manages. Hash them after converting CRLF to LF.\n';
const STYLE =
  '---\nid: style\ntitle: Style\nactivation: always\ncritical: false\ntags: []\npriority: 20\n---\n# Code\n\n- No console.log.\n- Never use any.\n- Be kind in reviews.\n';
const OFF = '---\nid: off-rule\ntitle: Off\nactivation: always\nenabled: false\ncritical: false\ntags: []\npriority: 30\n---\nUse pnpm.\n';

const CONFIG =
  'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\nworkspaces:\n  - { id: alpha }\n';

interface Env {
  temp: string;
  root: string;
  home: string;
  repo: string;
}

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, user: process.env.USERPROFILE, cwd: process.cwd() };
let env: Env;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function register(id: string, repo: string): void {
  const db = openDatabase(path.join(env.home, 'acc.db'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, repo);
  closeDatabase(db);
}

beforeEach(() => {
  const temp = mkdtempSync(path.join(tmpdir(), 'acc-audit-'));
  env = { temp, root: path.join(temp, 'root'), home: path.join(temp, 'acc-home'), repo: path.join(temp, 'work', 'alpha') };
  mkdirSync(env.home, { recursive: true });
  process.env.ACC_HOME = env.home;
  process.env.HOME = temp;
  process.env.USERPROFILE = temp;
  write(path.join(env.root, 'acc.config.yaml'), CONFIG);
  write(path.join(env.root, 'registry/rules/base/line-endings.md'), LINE_ENDINGS);
  write(path.join(env.root, 'registry/rules/base/style.md'), STYLE);
  write(path.join(env.root, 'registry/rules/base/off-rule.md'), OFF);
  mkdirSync(env.repo, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: env.repo });
  write(path.join(env.repo, '.gitattributes'), '* text=auto eol=lf\n');
  write(path.join(env.repo, '.eslintrc.json'), JSON.stringify({ root: true, rules: { 'no-console': 'error' } }));
  write(
    path.join(env.repo, 'package.json'),
    JSON.stringify({ name: 'alpha', packageManager: 'pnpm@10.0.0', scripts: { test: 'vitest run', lint: 'eslint .' } })
  );
  register('alpha', env.repo);
});

afterEach(() => {
  process.chdir(saved.cwd);
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['USERPROFILE', saved.user],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(env.temp, { recursive: true, force: true });
});

const audit = (options: { workspace?: string; rule?: string } = {}) => rulesAudit({ ...options, start: env.root, now: NOW }, env.home);

describe('acc rules audit <workspace>', () => {
  it('audits the rules the workspace receives against its repo facts', async () => {
    const report = await audit({ workspace: 'alpha' });
    expect(report.workspaceId).toBe('alpha');
    expect(report.rules).toBe(2);
    const byText = Object.fromEntries(report.findings.map((item) => [item.text, item]));
    expect(Object.keys(byText).sort()).toEqual([
      'Always write `\\n` line endings in files ACC manages. Hash them after converting CRLF to LF.',
      'Be kind in reviews.',
      'Never use any.',
      'No console.log.',
    ]);
    expect(byText['No console.log.']).toMatchObject({ verdict: 'enforced', ruleId: 'style', workspaceId: 'alpha', status: 'open' });
    expect(byText['Never use any.']).toMatchObject({ verdict: 'enforceable' });
    expect(byText['Be kind in reviews.']).toMatchObject({ verdict: 'prose', confidence: 0 });
    const lineEndings = report.findings.find((item) => item.ruleId === 'line-endings')!;
    expect(lineEndings.verdict).toBe('partly');
    expect(lineEndings.suggestions.map((item) => item.kind)).toEqual(['test']);
    expect(lineEndings.suggestions[0]?.verify).toBe('pnpm test');
    expect(report.summary.byVerdict).toEqual({ conflict: 0, enforceable: 1, partly: 1, enforced: 1, prose: 1 });
    expect(report.stored).toBe(true);
    expect(report.saved).toMatchObject({ added: 4, removed: 0 });
  });

  it('stores the findings and updates them on the next run', async () => {
    await audit({ workspace: 'alpha' });
    const db = openDatabase(path.join(env.home, 'acc.db'));
    expect(listFindings(db, { workspaceId: 'alpha' })).toHaveLength(4);
    closeDatabase(db);
    const again = await audit({ workspace: 'alpha' });
    expect(again.saved).toMatchObject({ added: 0, updated: 4 });
  });

  it('counts the corrections of the last 30 days per statement and ranks the corrected one first', async () => {
    const db = openDatabase(path.join(env.home, 'acc.db'));
    addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'left a console.log', right: 'No console.log', method: 'tool', now: NOW - DAY });
    addCorrection(db, {
      workspaceId: 'alpha',
      ruleId: 'style',
      wrong: 'console.log again',
      right: 'remove the console.log',
      method: 'tool',
      now: NOW - 2 * DAY,
    });
    addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'old', right: 'No console.log', method: 'tool', now: NOW - 40 * DAY });
    addCorrection(db, { workspaceId: 'other', ruleId: 'style', wrong: 'x', right: 'No console.log', method: 'tool', now: NOW - DAY });
    closeDatabase(db);
    const report = await audit({ workspace: 'alpha' });
    expect(report.findings[0]).toMatchObject({ text: 'No console.log.', corrections: 2 });
    expect(formatAudit(report)).toContain('corrected 2 times in 30 days');
  });

  it('leaves out a rule that is switched off here, and audits a single rule with --rule', async () => {
    const one = await audit({ workspace: 'alpha', rule: 'style' });
    expect(one.rules).toBe(1);
    expect(new Set(one.findings.map((item) => item.ruleId))).toEqual(new Set(['style']));
    await expect(audit({ workspace: 'alpha', rule: 'off-rule' })).rejects.toThrow(/Rule off-rule is not one of the 2 rules alpha receives/);
    await expect(audit({ rule: 'nope' })).rejects.toThrow(/Rule nope is not one of the/);
    // A partial run does not remove the findings of the other rules.
    const db = openDatabase(path.join(env.home, 'acc.db'));
    expect(listFindings(db, { workspaceId: 'alpha' }).map((item) => item.finding.ruleId)).toEqual(['style', 'style', 'style']);
    closeDatabase(db);
  });

  it('fails with a next step for a workspace that is not registered', async () => {
    await expect(audit({ workspace: 'ghost' })).rejects.toThrow(/Unknown workspace ghost/);
  });
});

describe('acc rules audit without a workspace', () => {
  it('audits registry rules with no repo facts: enforceable or prose only', async () => {
    const report = await audit();
    expect(report.workspaceId).toBeNull();
    expect(report.rules).toBe(3);
    expect(new Set(report.findings.map((item) => item.verdict))).toEqual(new Set(['enforceable', 'prose']));
    const db = openDatabase(path.join(env.home, 'acc.db'));
    expect(listFindings(db, { workspaceId: null })).toHaveLength(report.findings.length);
    closeDatabase(db);
  });

  it('does not create acc.db when there is none, and says nothing was stored', async () => {
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    const report = await audit();
    expect(report.stored).toBe(false);
    expect(existsSync(path.join(env.home, 'acc.db'))).toBe(false);
    expect(formatAudit(report)).toContain('Nothing was stored');
  });
});

describe('text and JSON output', () => {
  it('prints the summary, the suggestions with snippet and verify, and the prose statements in a short list', async () => {
    const text = formatAudit(await audit({ workspace: 'alpha' }));
    const lines = text.split('\n');
    expect(lines[0]).toBe('audit alpha: 4 statements in 2 rules');
    expect(lines[1]).toBe('  conflict 0, enforceable 1, partly 1, enforced 1, prose 1');
    expect(text).toMatch(/enforced statements still cost about \d+ tokens in every session/);
    expect(text).toContain('enforceable  style#');
    expect(text).toContain('partly       line-endings#');
    expect(text).toContain('  basis: catalog: lf-line-endings; gitattributes: * text=auto eol=lf');
    expect(text).toContain('  suggest [lint] @typescript-eslint/no-explicit-any: error -> .eslintrc.json');
    expect(text).toContain('      "rules": {\n        "@typescript-eslint/no-explicit-any": "error"\n      }');
    expect(text).toContain('    verify: pnpm lint');
    expect(text).toContain('    needs: typescript-eslint');
    expect(text).toMatch(/prose \(1\): no check found, the rule text stays\n {2}style#[0-9a-f]{10} {2}Be kind in reviews\./);
    expect(text.split('\n').every((line) => line.length < 200)).toBe(true);
  });

  it('says so when there is nothing to audit', async () => {
    rmSync(path.join(env.root, 'registry'), { recursive: true });
    expect(formatAudit(await audit())).toBe('audit registry and library rules (no repo facts): 0 rules, no statements to audit.');
  });

  it('prints JSON with --json', async () => {
    // The command looks for the ACC root from the current folder.
    process.chdir(env.root);
    const json = JSON.parse(await rulesAuditCommand(args('alpha', '--json'), env.home)) as {
      workspaceId: string;
      findings: { status: string }[];
      factsHash: string;
    };
    expect(json.workspaceId).toBe('alpha');
    expect(json.findings).toHaveLength(4);
    expect(json.factsHash).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('acc rules audit dismiss', () => {
  it('dismisses a finding, hides it from the text and keeps it in JSON', async () => {
    process.chdir(env.root);
    const first = await audit({ workspace: 'alpha' });
    const target = first.findings.find((item) => item.text === 'Never use any.')!;
    expect(await rulesAuditCommand(args('dismiss', target.statementId, '--workspace', 'alpha'), env.home)).toBe(`dismissed ${target.statementId} in alpha`);
    const text = await rulesAuditCommand(args('alpha'), env.home);
    expect(text).not.toContain(target.statementId);
    expect(text).toContain('1 dismissed (shown with --json)');
    const json = JSON.parse(await rulesAuditCommand(args('alpha', '--json'), env.home)) as {
      findings: { statementId: string; status: string }[];
      saved: { keptDismissed: number };
    };
    expect(json.findings.find((item) => item.statementId === target.statementId)?.status).toBe('dismissed');
    expect(json.saved.keptDismissed).toBe(1);
    // Without --workspace the only workspace that has it is used.
    expect(await rulesAuditCommand(args('dismiss', target.statementId), env.home)).toBe(`dismissed ${target.statementId} in alpha`);
  });

  it('explains usage errors and unknown statements', async () => {
    await expect(rulesAuditCommand(args('dismiss'), env.home)).rejects.toThrow(/Usage: acc rules audit dismiss/);
    await expect(rulesAuditCommand(args('dismiss', 'x#1'), env.home)).rejects.toThrow(/No audit finding x#1/);
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    await expect(rulesAuditCommand(args('dismiss', 'x#1'), env.home)).rejects.toThrow(/No ACC database yet/);
  });

  it('requires a workspace for resolution and skips JSON configs', async () => {
    process.chdir(env.root);
    await expect(rulesAuditCommand(args('--resolve'), env.home)).rejects.toThrow('requires a workspace');
    expect(await rulesAuditCommand(args('alpha', '--resolve'), env.home)).toContain('no-console');
  });
  it('resolves only enabled rules with local tooling', () => {
    write(path.join(env.repo, 'eslint.config.js'), 'throw Error()');
    write(path.join(env.repo, 'src/index.ts'), '');
    const facts = scanWorkspace(env.repo, 'alpha');
    resolveLint(env.repo, facts, (bin, argv, options) => {
      expect(bin).toBe('pnpm');
      expect(argv).toEqual(['exec', 'eslint', '--print-config', path.join(env.repo, 'src/index.ts')]);
      expect(options).toMatchObject({ timeoutMs: 30000, env: { COREPACK_ENABLE_NETWORK: '0' } });
      return { status: 0, stderr: '', stdout: JSON.stringify({ rules: { a: [2], b: 'off', c: 0 } }) };
    });
    expect(facts.eslint.options.rules).toEqual(['a']);
    expect(() => resolveLint(env.repo, facts, () => ({ status: 1, stderr: 'timeout', stdout: '' }))).toThrow('timeout');
  });
  it('reviews only unmatched statements and rejects unproven enforcement', async () => {
    const { findings } = await audit({ workspace: 'alpha' });
    const item = findings.find((row) => row.confidence === 0)!;
    const facts = scanWorkspace(env.repo, 'alpha');
    const answer = { statementId: item.statementId, basis: ['a@example.org'], suggestions: [], confidence: 1, verdict: 'prose' };
    const result = reviewUnmatched(findings, facts, (prompt) => {
      expect(prompt).toContain(item.text);
      expect(prompt).not.toContain('No console.log.');
      expect(prompt).not.toContain('vitest run');
      return JSON.stringify([answer]);
    });
    expect(result.find((row) => row.statementId === item.statementId)).toMatchObject({ source: 'llm', confidence: 0.7, basis: ['[email]'] });
    for (const output of ['bad', '[{}]', JSON.stringify([{ ...answer, verdict: 'enforced' }])])
      expect(reviewUnmatched(findings, facts, () => output)).toEqual(findings);
  });
  it('suggests on-demand only for complete coverage and warns on drift', async () => {
    write(
      path.join(env.root, 'registry/rules/base/style.md'),
      STYLE.split('# Code')[0]!.replace('title:', 'enforcedBy: [{kind: lint, ref: no-console}]\ntitle:') + 'No console.log.'
    );
    expect((await audit({ workspace: 'alpha' })).onDemandSuggestions).toEqual(['style']);
    const warnings = () => lintRegistry(env.root, { workspacePaths: { alpha: env.repo } }).filter((issue) => issue.message.includes('enforcedBy'));
    expect(warnings()).toEqual([]);
    write(path.join(env.repo, '.eslintrc.json'), '{}');
    expect(warnings()).toMatchObject([{ severity: 'warn' }]);
    expect((await audit({ workspace: 'alpha' })).onDemandSuggestions).toEqual([]);
  });
});

describe('acc rules audit through the CLI entry', () => {
  it('runs and prints for the ACC home it is given', async () => {
    process.chdir(env.root);
    const written: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => (written.push(String(chunk)), true)) as typeof process.stdout.write;
    try {
      await run(['rules', 'audit', 'alpha', '--rule', 'line-endings', '--json']);
    } finally {
      process.stdout.write = original;
    }
    const parsed = JSON.parse(written.join('')) as { rules: number; findings: { verdict: string }[] };
    expect(parsed.rules).toBe(1);
    expect(parsed.findings.map((item) => item.verdict)).toEqual(['partly']);
  });
});

describe('acc doctor hint', () => {
  async function lines(): Promise<string[]> {
    return doctorChecks({ workspaces: [], home: env.temp, kiroVersion: null, now: NOW, pathEnv: '' });
  }

  it('names a rule corrected 3 times in 30 days that no audit has seen, and drops the line after the audit', async () => {
    const db = openDatabase(path.join(env.home, 'acc.db'));
    for (const ago of [DAY, 2 * DAY, 3 * DAY])
      addCorrection(db, { workspaceId: 'alpha', ruleId: 'line-endings', wrong: 'CRLF', right: 'LF', method: 'tool', now: NOW - ago });
    for (const ago of [DAY, 2 * DAY]) addCorrection(db, { workspaceId: 'alpha', ruleId: 'style', wrong: 'x', right: 'y', method: 'tool', now: NOW - ago });
    closeDatabase(db);
    expect(await lines()).toContain('warn rule line-endings was corrected 3 times: acc rules audit alpha');
    expect((await lines()).filter((line) => line.includes('was corrected'))).toHaveLength(1);
    await audit({ workspace: 'alpha' });
    expect((await lines()).filter((line) => line.includes('was corrected'))).toEqual([]);
  });

  it('adds nothing without a database or without corrections', async () => {
    expect((await lines()).filter((line) => line.includes('was corrected'))).toEqual([]);
    rmSync(path.join(env.home, 'acc.db'), { force: true });
    expect((await lines()).filter((line) => line.includes('was corrected'))).toEqual([]);
  });
});
