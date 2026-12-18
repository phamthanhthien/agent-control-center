import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { heuristicEstimator } from '@acc/core';
import { accToolDescriptors } from './descriptors.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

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
    // Design §1.3: all gateway meta-tools together add at most 900 tokens. Only find_mcp and call_tool exist so far.
    expect(cost('find_mcp') + cost('call_tool')).toBeLessThanOrEqual(900);
    for (const [old, current] of [
      ['acc_search_tool', 'find_mcp'],
      ['acc_call_tool', 'call_tool'],
    ] as const) {
      expect(byName.get(old)?.description).toMatch(new RegExp(`^Deprecated: use ${current}`));
      expect(byName.get(current)?.description).not.toMatch(/^Deprecated/);
    }
  });
});
