import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lintRegistry, loadMcpServers, loadRegistry } from '../index.js';
import { loadTools } from '../tools/index.js';
import { resolveArtifactState } from './switches.js';

const ROOT = path.resolve(import.meta.dirname, '../../../..');

describe('library additions (shadcn, pstack, curated agents)', () => {
  it('loads the new skills with ACC frontmatter and opt-in defaults', () => {
    const { skills, agents } = loadRegistry(ROOT);
    const bySkill = Object.fromEntries(skills.map((skill) => [skill.name, skill]));
    expect(bySkill.shadcn).toMatchObject({ invocation: 'auto', enabled: false, tags: expect.arrayContaining(['shadcn']) });
    expect(bySkill.pstack).toMatchObject({ invocation: 'manual', enabled: false, tags: expect.arrayContaining(['pstack']) });
    expect(bySkill.pstack?.body).toContain('acc skill on pstack');
    expect(bySkill.shadcn?.body).toContain('acc tools enable shadcn');

    const curated = ['code-reviewer', 'frontend-architect', 'security-auditor', 'test-engineer', 'debugger'];
    for (const name of curated) {
      const agent = agents.find((item) => item.name === name);
      expect(agent, name).toBeDefined();
      expect(agent?.enabled).toBe(false);
    }
    expect(agents.find((item) => item.name === 'security-auditor')?.readOnly).toBe(true);
    expect(agents.find((item) => item.name === 'test-engineer')?.tools).toEqual(expect.arrayContaining(['read', 'edit', 'write', 'shell']));
  });

  it('registers the shadcn MCP tool off by default for per-workspace enable', () => {
    const shadcn = loadTools(ROOT).find((tool) => tool.id === 'shadcn');
    expect(shadcn).toMatchObject({
      default: false,
      kinds: ['mcp'],
      install: { method: 'none' },
      mcp: { command: 'npx', args: ['shadcn@latest', 'mcp'], gateway: false },
    });
    // Shared registry MCP stays ACC-only; shadcn is a tool entry, not servers.yaml.
    expect(loadMcpServers(ROOT).map((server) => server.id)).toEqual(['agent-control-center']);
  });

  it('keeps opt-in skills off until a workspace switch turns them on', () => {
    const skill = loadRegistry(ROOT).skills.find((item) => item.name === 'pstack');
    expect(skill).toBeDefined();
    const subject = { kind: 'skill' as const, id: 'pstack', enabled: skill!.enabled };
    expect(resolveArtifactState(subject, 'demo', []).on).toBe(false);
    expect(resolveArtifactState(subject, 'demo', [{ kind: 'skill', artifactId: 'pstack', workspaceId: 'demo', state: 'on' }]).on).toBe(true);
  });

  it('passes registry lint with the new files', () => {
    expect(lintRegistry(ROOT).filter((issue) => issue.severity !== 'warn')).toEqual([]);
  });
});
