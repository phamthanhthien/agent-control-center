import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadRegistry, mergeTiers, resolveRoles, type ResolvedRole } from '@acc/core';
import { renderClaudeAgents } from './index.js';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
/** Enabled registry roles only — mirrors what sync exports when no workspace `only` list is set. */
const roles = resolveRoles(loadRegistry(ROOT).agents, null).roles.filter((role) => role.enabled);
const byName = (name: string): ResolvedRole => {
  const found = roles.find((role) => role.name === name);
  if (!found) throw new Error(`no role ${name}`);
  return found;
};
const render = (list: ResolvedRole[] = roles) => renderClaudeAgents(list, mergeTiers());
const text = (name: string): string => render([byName(name)])[0]?.content ?? '';

describe('renderClaudeAgents', () => {
  it('writes one marker-owned workspace file per role, sorted by name', () => {
    const files = render();
    expect(files.map((file) => file.path)).toEqual([
      '.claude/agents/advisor.md',
      '.claude/agents/chief.md',
      '.claude/agents/director.md',
      '.claude/agents/explore.md',
      '.claude/agents/explorer.md',
      '.claude/agents/planner.md',
      '.claude/agents/researcher.md',
      '.claude/agents/reviewer.md',
      '.claude/agents/specialist.md',
      '.claude/agents/verifier.md',
      '.claude/agents/worker.md',
    ]);
    for (const file of files) {
      expect(file).toMatchObject({ scope: 'workspace', targetId: 'claude-code', ownership: 'marker' });
      expect(file.content.split('\n')[0]).toBe('---');
      expect(file.content.split('\n')[1]).toMatch(/^# Managed by agent-control-center \(agent [a-z]+\)/);
      expect(file.content).not.toContain('\r');
    }
  });

  it('matches the golden planner file', () => {
    expect(text('planner')).toBe(`---
# Managed by agent-control-center (agent planner). Change it with \`acc agent set planner\`; a hand edit here is kept, not synced.
name: planner
description: "Breaks a task into ordered steps and picks an approach. Use before a change that touches more than one file."
tools: Read, Grep, Glob, WebFetch, WebSearch
disallowedTools: Edit, Write, NotebookEdit
model: opus
effort: high
---

Plan the requested change. Read the code you need, list the steps in order, name the files each step touches and the risks.
Do not edit files. End with the first step to take.
`);
  });

  it('matches the golden worker, explorer, researcher, advisor and reviewer headers', () => {
    const header = (name: string): string => text(name).split('\n').slice(2, text(name).split('\n').indexOf('---', 1)).join('\n');
    expect(header('worker')).toBe(
      'name: worker\ndescription: "Implements one step of a plan and runs the tests. Use for the actual code change."\nmodel: sonnet\neffort: medium'
    );
    expect(header('explorer')).toContain('tools: Read, Grep, Glob\ndisallowedTools: Edit, Write, NotebookEdit\nmodel: haiku\neffort: low');
    expect(header('researcher')).toContain('model: haiku\neffort: medium');
    expect(header('advisor')).toContain('model: opus\neffort: high');
    expect(header('reviewer')).toBe(
      'name: reviewer\ndescription: "Read-only reviewer for plans and diffs."\ntools: Read, Grep\ndisallowedTools: Edit, Write, NotebookEdit\nmodel: inherit'
    );
  });

  it('is byte-identical across runs and for a CRLF body', () => {
    expect(render()).toEqual(render());
    const crlf = { ...byName('worker'), body: byName('worker').body.replace(/\n/g, '\r\n') };
    expect(render([crlf])[0]?.content).toBe(render([byName('worker')])[0]?.content);
  });

  it('names the file after the per-tool override name', () => {
    const renamed: ResolvedRole = { ...byName('explorer'), overrides: { 'claude-code': { name: 'Explore' } } };
    const [file] = render([renamed]);
    expect(file?.path).toBe('.claude/agents/Explore.md');
    expect(file?.content).toContain('\nname: Explore\n');
  });

  it('writes a literal model id verbatim and never writes an advisor key', () => {
    const custom: ResolvedRole = { ...byName('worker'), model: 'claude-sonnet-5.5' };
    expect(render([custom])[0]?.content).toContain('\nmodel: claude-sonnet-5.5\n');
    for (const file of render()) expect(file.content).not.toMatch(/^advisor/m);
  });
});
