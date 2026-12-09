import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
});
