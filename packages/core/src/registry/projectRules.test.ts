import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  constitutionOverlaps,
  lintRegistry,
  loadRegistry,
  migrateProjectRules,
  projectRulesDir,
  normalizeInvocation,
  parseJsonc,
  readSpeckitInstall,
  readSpeckitSkillFile,
  redactCommand,
  scanWorkspace,
  speckitDelivery,
} from '../index.js';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function rule(id: string, body = 'Use the thing.\n'): string {
  return `---\nid: ${id}\ntitle: ${id}\nactivation: manual\ntags: []\nenabled: false\n---\n${body}`;
}

function registry(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-proj-'));
  write(
    path.join(root, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\nworkspaces:\n  - { id: alpha }\n  - { id: beta }\n'
  );
  write(path.join(root, 'registry/rules/base/shared.md'), rule('shared'));
  return root;
}

describe('project rules', () => {
  it('loads registry/project/<id>/*.md with the workspace id from the folder', () => {
    const root = registry();
    write(path.join(root, 'registry/project/alpha/only-alpha.md'), rule('only-alpha'));
    write(path.join(root, 'registry/project/alpha/facts.json'), '{}');
    const rules = loadRegistry(root).rules;
    expect(rules.find((item) => item.id === 'only-alpha')?.workspaceId).toBe('alpha');
    expect(rules.find((item) => item.id === 'shared')?.workspaceId).toBeUndefined();
  });

  it('lint errors on an unregistered folder and on an id that collides with a shared rule', () => {
    const root = registry();
    write(path.join(root, 'registry/project/ghost/x.md'), rule('x'));
    write(path.join(root, 'registry/project/alpha/shared.md'), rule('shared'));
    write(path.join(root, 'registry/project/alpha/ok.md'), rule('ok'));
    const messages = lintRegistry(root).map((issue) => issue.message);
    expect(messages.some((message) => message.includes('ghost is not a registered workspace id'))).toBe(true);
    expect(messages.some((message) => message.includes('collides with the shared rule'))).toBe(true);
    expect(messages.filter((message) => message.includes('ok'))).toEqual([]);
  });

  it('lint accepts any folder name when the config lists no workspaces', () => {
    const root = registry();
    write(path.join(root, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local, path: . }\n');
    write(path.join(root, 'registry/project/ghost/x.md'), rule('x'));
    expect(
      lintRegistry(root)
        .map((issue) => issue.message)
        .filter((message) => message.includes('registered'))
    ).toEqual([]);
  });

  it('lint accepts a folder registered in acc.db even when the yaml list does not name it', () => {
    const root = registry();
    write(path.join(root, 'registry/project/ghost/x.md'), rule('x'));
    const messages = lintRegistry(root, { workspacePaths: { ghost: '/tmp/ghost' } }).map((issue) => issue.message);
    expect(messages.filter((message) => message.includes('registered'))).toEqual([]);
  });

  it('lint errors on a project rule that reuses another project rule id', () => {
    const root = registry();
    write(path.join(root, 'registry/project/alpha/dup.md'), rule('dup'));
    write(path.join(root, 'registry/project/beta/dup.md'), rule('dup'));
    expect(lintRegistry(root).some((issue) => issue.message.includes('duplicate id dup'))).toBe(true);
  });

  it('reserves speckit-* for Spec Kit skills', () => {
    const root = registry();
    write(path.join(root, 'registry/skills/speckit-mine/SKILL.md'), '---\nname: speckit-mine\ndescription: x\n---\nbody\n');
    expect(lintRegistry(root).some((issue) => issue.message.includes('reserved'))).toBe(true);
  });

  it('warns, without failing, when a rule repeats a constitution heading or paragraph', () => {
    const root = registry();
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    const paragraph =
      'Every service call goes through the services layer and components never import the network client directly because that keeps the boundary testable and replaceable.';
    write(path.join(repo, '.specify/memory/constitution.md'), `# Constitution\n\n## III. Services Boundary\n\n${paragraph}\n`);
    write(
      path.join(root, 'registry/project/alpha/dup.md'),
      rule('dup', `## III. Services Boundary\n\n${paragraph}\n\nsee constitution §III Services Boundary\n`)
    );
    write(path.join(root, 'registry/project/alpha/link.md'), rule('link', 'Keep hooks in `src/hooks`. See constitution §III Services Boundary.\n'));
    const issues = lintRegistry(root, { workspacePaths: { alpha: repo } });
    const warns = issues.filter((issue) => issue.severity === 'warn');
    expect(warns.map((issue) => issue.file)).toEqual(['registry/project/alpha/dup.md', 'registry/project/alpha/dup.md']);
    expect(issues.filter((issue) => issue.severity !== 'warn')).toEqual([]);
    expect(constitutionOverlaps('Keep hooks in `src/hooks`.\n', `# C\n\n## Services Boundary\n`)).toEqual([]);
  });
});

describe('project rules on the machine (ACC_HOME)', () => {
  it('loads <ACC_HOME>/project/<id>/*.md and shows the path without the machine folder', () => {
    const root = registry();
    write(path.join(projectRulesDir(), 'alpha/home-rule.md'), rule('home-rule'));
    const found = loadRegistry(root).rules.find((item) => item.id === 'home-rule');
    expect(found?.workspaceId).toBe('alpha');
    expect(found?.sourcePath).toBe('project/alpha/home-rule.md');
    expect(lintRegistry(root).filter((issue) => issue.severity !== 'warn')).toEqual([]);
  });

  it('still reads the old registry/project folder, and the machine copy wins for the same file', () => {
    const root = registry();
    write(path.join(root, 'registry/project/alpha/old.md'), rule('old'));
    write(path.join(root, 'registry/project/alpha/same.md'), rule('same', 'old text\n'));
    write(path.join(projectRulesDir(), 'alpha/same.md'), rule('same', 'new text\n'));
    const rules = loadRegistry(root).rules;
    expect(rules.find((item) => item.id === 'old')?.sourcePath).toBe('registry/project/alpha/old.md');
    const same = rules.filter((item) => item.id === 'same');
    expect(same).toHaveLength(1);
    expect(same[0]?.body).toContain('new text');
  });

  it('migrates by copying, keeps the source and is idempotent', () => {
    const root = registry();
    write(path.join(root, 'registry/project/alpha/a.md'), rule('a'));
    write(path.join(root, 'registry/project/alpha/facts.json'), '{}');
    const first = migrateProjectRules(root);
    expect(first.copied.sort()).toEqual(['alpha/a.md', 'alpha/facts.json']);
    expect(existsSync(path.join(root, 'registry/project/alpha/a.md'))).toBe(true);
    expect(readFileSync(path.join(projectRulesDir(), 'alpha/facts.json'), 'utf8')).toBe('{}');
    const second = migrateProjectRules(root);
    expect(second.copied).toEqual([]);
    expect(second.skipped.sort()).toEqual(['alpha/a.md', 'alpha/facts.json']);
    write(path.join(projectRulesDir(), 'alpha/a.md'), rule('a', 'edited on this machine\n'));
    migrateProjectRules(root);
    expect(readFileSync(path.join(projectRulesDir(), 'alpha/a.md'), 'utf8')).toContain('edited on this machine');
  });
});

describe('scanWorkspace', () => {
  it('reads package.json, tsconfig aliases and layout without secrets', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-scan-'));
    write(
      path.join(repo, 'package.json'),
      JSON.stringify({
        name: 'shop',
        packageManager: 'pnpm@10.0.0',
        scripts: { lint: 'eslint .', codegen: 'API_KEY=abc123 graphql-codegen', test: 'vitest' },
        dependencies: { next: '15', react: '19' },
        devDependencies: { typescript: '5', prettier: '3' },
      })
    );
    write(path.join(repo, 'tsconfig.json'), '{\n // comment\n "compilerOptions": { "strict": true, "paths": { "@/*": ["./src/*"], }, },\n}\n');
    write(path.join(repo, '.prettierrc'), '{"singleQuote": true, "printWidth": 120}');
    write(path.join(repo, 'src/components/ui/button.tsx'), 'x');
    write(path.join(repo, 'src/lib/a.ts'), 'x');
    write(path.join(repo, '.kiro/steering/code.md'), '---\ninclusion: always\n---\n# Code rules\nSECRET_BODY_TEXT\n');
    const facts = scanWorkspace(repo, 'shop');
    expect(facts.packageManager).toBe('pnpm@10.0.0');
    expect(facts.root?.frameworks).toEqual(['next', 'react']);
    expect(facts.root?.scripts.codegen).toBe('API_KEY=<redacted> graphql-codegen');
    expect(facts.tsconfigs[0]?.paths).toEqual({ '@/*': ['./src/*'] });
    expect(facts.prettier.options).toEqual({ singleQuote: true, printWidth: 120 });
    expect(facts.layout[0]).toEqual({ dir: 'src', children: ['components', 'components/ui', 'lib'] });
    expect(facts.existingGuidance[0]).toMatchObject({ path: '.kiro/steering/code.md', title: 'Code rules', applies: { inclusion: 'always' } });
    expect(JSON.stringify(facts)).not.toContain('abc123');
    expect(JSON.stringify(facts)).not.toContain('SECRET_BODY_TEXT');
  });

  it('expands pnpm workspace globs', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-scan-'));
    write(path.join(repo, 'package.json'), '{"name":"root"}');
    write(path.join(repo, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
    write(path.join(repo, 'apps/web/package.json'), '{"name":"web","dependencies":{"next":"1"}}');
    write(path.join(repo, 'apps/web/src/app/page.tsx'), 'x');
    const facts = scanWorkspace(repo, 'm');
    expect(facts.monorepo?.tool).toBe('pnpm');
    expect(facts.packages.map((item) => item.path)).toEqual(['apps/web']);
    expect(facts.layout).toEqual([{ dir: 'apps/web/src', children: ['app'] }]);
  });

  it('helpers', () => {
    expect(redactCommand('A=1 B="x y" run')).toBe('A=<redacted> B=<redacted> run');
    expect(parseJsonc('{"a": "// not a comment", /* c */ "b": 1,}')).toEqual({ a: '// not a comment', b: 1 });
  });
});

function speckitRepo(): string {
  const repo = mkdtempSync(path.join(tmpdir(), 'acc-sk-'));
  write(
    path.join(repo, '.specify/integration.json'),
    JSON.stringify({
      version: '1.0.14',
      installed_integrations: ['cursor-agent'],
      integration_settings: { 'cursor-agent': { invoke_separator: '-' } },
      default_integration: 'cursor-agent',
    })
  );
  write(path.join(repo, '.specify/integrations/cursor-agent.manifest.json'), JSON.stringify({ files: { '.cursor/skills/speckit-plan/SKILL.md': 'h' } }));
  write(path.join(repo, '.specify/extensions/.registry'), JSON.stringify({ extensions: { bug: { registered_skills: ['speckit-bug-fix'] } } }));
  write(path.join(repo, '.specify/extensions.yml'), 'installed:\n  - bug\n');
  write(path.join(repo, '.cursor/skills/speckit-plan/SKILL.md'), '---\nname: "speckit-plan"\ndescription: "Plan it."\n---\n\nRun /speckit-tasks next.\n');
  write(path.join(repo, '.cursor/skills/speckit-bug-fix/SKILL.md'), '---\nname: "speckit-bug-fix"\ndescription: "Fix a bug."\n---\n\nbody\n');
  write(path.join(repo, '.cursor/skills/other-skill/SKILL.md'), '---\nname: other-skill\ndescription: not ours\n---\n');
  return repo;
}

describe('Spec Kit index', () => {
  it('returns null without .specify', () => {
    expect(readSpeckitInstall(mkdtempSync(path.join(tmpdir(), 'acc-none-')))).toBeNull();
  });

  it('indexes skills with their source, version and hash, and leaves other skills alone', () => {
    const repo = speckitRepo();
    const install = readSpeckitInstall(repo);
    expect(install?.version).toBe('1.0.14');
    expect(install?.extensions).toEqual(['bug']);
    expect(install?.skills.map((skill) => [skill.name, skill.source, skill.sourcePath])).toEqual([
      ['speckit-bug-fix', 'bug', '.cursor/skills/speckit-bug-fix/SKILL.md'],
      ['speckit-plan', 'core', '.cursor/skills/speckit-plan/SKILL.md'],
    ]);
    expect(install?.skills[1]?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    const file = readSpeckitSkillFile(repo, install!.skills[1]!);
    expect(file?.skillMarkdown).toContain('Run /speckit-tasks next.');
    expect(file?.body.trim().startsWith('Run /speckit-tasks')).toBe(true);
  });

  it('reads the generic integration (commands in .specify/commands) and normalises the invocation syntax', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-gen-'));
    write(
      path.join(repo, '.specify/integration.json'),
      JSON.stringify({
        version: '1.0.14',
        installed_integrations: ['generic'],
        integration_settings: { generic: { invoke_separator: '.', parsed_options: { commands_dir: '.specify/commands/' } } },
      })
    );
    write(path.join(repo, '.specify/commands/speckit.plan.md'), '---\ndescription: Plan it.\n---\n\nThen run /speckit.tasks and /speckit.bug.fix.\n');
    const install = readSpeckitInstall(repo);
    expect(install?.skills).toMatchObject([{ name: 'speckit-plan', format: 'command', integration: 'generic' }]);
    const file = readSpeckitSkillFile(repo, install!.skills[0]!);
    expect(file?.skillMarkdown).toContain('name: "speckit-plan"');
    expect(file?.skillMarkdown).toContain('Then run /speckit-tasks and /speckit-bug-fix.');
    expect(normalizeInvocation('see speckit.plan and e.g. file.speckit')).toBe('see speckit-plan and e.g. file.speckit');
  });

  it('says how each tool receives the skills', () => {
    const install = { integrations: ['cursor-agent'] };
    expect(speckitDelivery(install, 'cursor', 'hybrid')).toBe('native (Spec Kit)');
    expect(speckitDelivery(install, 'kiro', 'hybrid')).toBe('native (ACC)');
    expect(speckitDelivery(install, 'kiro', 'mcp-only')).toBe('MCP');
    expect(speckitDelivery(install, 'agents-md', 'hybrid')).toBe('MCP');
  });
});
