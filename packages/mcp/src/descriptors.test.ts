import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { heuristicEstimator } from '@acc/core';
import { accToolDescriptors } from './descriptors.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Most tokens all gateway meta-tools may cost together, by `heuristicEstimator` on their whole descriptors. */
const GATEWAY_TOKEN_CEILING = 1100;

describe('accToolDescriptors', () => {
  it('lists the ACC tools with name, description and input schema, without calling any', async () => {
    const tools = await accToolDescriptors(root);
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['get_rules', 'get_skill', 'search', 'resume_context']));
    expect(tools.every((tool) => tool.description.length > 0 && typeof tool.inputSchema === 'object')).toBe(true);
    expect(await accToolDescriptors(root)).toBe(tools);
  });

  it('keeps the gateway tools within their token target and lists the old names as deprecated aliases', async () => {
    const tools = await accToolDescriptors(root);
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    const cost = (name: string): number => heuristicEstimator.estimate(JSON.stringify(byName.get(name)));
    // Design §1.3 aims at 900 tokens for all gateway meta-tools (find_skill, find_rule, find_agent, find_mcp, get_agent,
    // call_tool). Measured with heuristicEstimator on the whole descriptor (name, description, schema as JSON), the six cost
    // about 1050 with the shared `query`, `queries` and `limit` parameters, because the estimator charges every JSON
    // punctuation mark and the SDK adds a `$schema` URL to each schema. This is the enforced ceiling; a new tool or a
    // longer description must fit under it or raise it on purpose.
    const meta = ['find_skill', 'find_rule', 'find_agent', 'find_mcp', 'get_agent', 'call_tool'];
    for (const name of meta) expect(byName.has(name), name).toBe(true);
    const total = meta.reduce((sum, name) => sum + cost(name), 0);
    expect(total).toBeLessThanOrEqual(GATEWAY_TOKEN_CEILING);
    // Each one stays short on its own too: every word is paid for in every session.
    for (const name of meta) expect(cost(name), name).toBeLessThanOrEqual(200);
    for (const [old, current] of [
      ['acc_search_tool', 'find_mcp'],
      ['acc_call_tool', 'call_tool'],
      ['search', 'find_skill'],
    ] as const) {
      expect(byName.get(old)?.description).toMatch(new RegExp(`^Deprecated: use ${current}`));
      expect(byName.get(current)?.description).not.toMatch(/^Deprecated/);
    }
    expect(byName.get('search')?.description).toMatch(/find_rule/);
    expect(byName.get('search')?.description).toMatch(/find_mcp/);
  });

  it('describes when to call each finder and names the follow-up tool', async () => {
    const byName = new Map((await accToolDescriptors(root)).map((tool) => [tool.name, tool.description]));
    expect(byName.get('find_skill')).toMatch(/get_skill/);
    expect(byName.get('find_rule')).toMatch(/get_rules/);
    expect(byName.get('find_agent')).toMatch(/get_agent/);
    expect(byName.get('find_mcp')).toMatch(/call_tool/);
  });
});
