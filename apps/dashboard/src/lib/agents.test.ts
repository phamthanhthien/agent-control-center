import { describe, expect, it } from 'vitest';
import { AGENT_IDS, TARGET_IDS, agentLabel, enabledAgentIds, enabledTargetIds, onlyEnabled, pickerAgents, targetOfAgent } from './agents';

describe('enabledTargetIds', () => {
  it('keeps agents-md, which is an adapter, and the listing order', () => {
    expect(enabledTargetIds(['hermes', 'agents-md', 'kiro', 'cursor'])).toEqual(['cursor', 'kiro', 'agents-md', 'hermes']);
    expect(enabledTargetIds([])).toEqual([]);
  });

  it('lists the five adapters of today and Hermes', () => {
    expect(TARGET_IDS).toEqual(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes']);
    expect(AGENT_IDS).toEqual(['cursor', 'kiro', 'claude-code', 'codex', 'hermes']);
  });
});

describe('enabledAgentIds', () => {
  it('keeps the enabled tools in listing order and drops agents-md, which is a file format', () => {
    expect(enabledAgentIds(['hermes', 'agents-md', 'kiro', 'cursor'])).toEqual(['cursor', 'kiro', 'hermes']);
  });

  it('shows nothing for a tool that is off, Hermes included, until it is switched on', () => {
    expect(enabledAgentIds(['cursor', 'kiro', 'agents-md'])).toEqual(['cursor', 'kiro']);
    expect(enabledAgentIds(['cursor', 'kiro', 'hermes'])).toContain('hermes');
    expect(enabledAgentIds([])).toEqual([]);
  });

  it('keeps a custom adapter after the known tools', () => {
    expect(enabledAgentIds(['copilot', 'codex', 'cursor'])).toEqual(['cursor', 'codex', 'copilot']);
  });
});

describe('onlyEnabled and pickerAgents', () => {
  const rows = [{ tool: 'cursor' }, { tool: 'codex' }, { tool: null }, { tool: 'hermes' }];

  it('keeps the items of an enabled tool and the ones that belong to no tool', () => {
    expect(onlyEnabled(rows, ['cursor', 'hermes'], (row) => row.tool)).toEqual([{ tool: 'cursor' }, { tool: null }, { tool: 'hermes' }]);
    expect(onlyEnabled(rows, [], (row) => row.tool)).toEqual([{ tool: null }]);
  });

  it('adds a selected tool that is off, once, so a saved filter still matches its list', () => {
    expect(pickerAgents(['cursor', 'kiro'], 'codex')).toEqual(['cursor', 'kiro', 'codex']);
    expect(pickerAgents(['cursor', 'kiro'], 'kiro')).toEqual(['cursor', 'kiro']);
    expect(pickerAgents(['cursor'], '')).toEqual(['cursor']);
    expect(pickerAgents(['cursor'], null)).toEqual(['cursor']);
  });
});

describe('labels and ids', () => {
  it('names every tool and shows an unknown id as it is', () => {
    expect(AGENT_IDS.map(agentLabel)).toEqual(['Cursor', 'Kiro', 'Claude Code', 'Codex', 'Hermes Agent']);
    expect(agentLabel('agents-md')).toBe('AGENTS.md');
    expect(agentLabel('windsurf')).toBe('windsurf');
  });

  it('maps an ACP agent id to its target id', () => {
    expect(targetOfAgent('claude')).toBe('claude-code');
    expect(targetOfAgent('hermes')).toBe('hermes');
    expect(targetOfAgent('kiro')).toBe('kiro');
  });
});
