import { describe, expect, it } from 'vitest';
import { effortLabel, effortOf, familyOf, groupModels, pickVariant, splitEffort } from './model-effort';

describe('splitEffort', () => {
  it('reads the effort from Cursor bracket settings and keeps the other settings', () => {
    expect(splitEffort('claude-opus-5-5[context=300k,effort=medium,fast=false]')).toEqual({
      base: 'claude-opus-5-5[context=300k,fast=false]',
      effort: 'medium',
      weak: false,
    });
    expect(splitEffort('gpt-5[reasoning_effort=HIGH]')).toEqual({ base: 'gpt-5', effort: 'high', weak: false });
    expect(splitEffort('default[]')).toEqual({ base: 'default[]', effort: null, weak: false });
  });

  it('reads a codex-acp slash suffix and a trailing level', () => {
    expect(splitEffort('gpt-5.5/high')).toEqual({ base: 'gpt-5.5', effort: 'high', weak: false });
    expect(splitEffort('o3-mini-low')).toEqual({ base: 'o3-mini', effort: 'low', weak: true });
    expect(splitEffort('gpt-5.4-mini')).toEqual({ base: 'gpt-5.4-mini', effort: null, weak: false });
    expect(splitEffort('gpt-5/fast')).toEqual({ base: 'gpt-5/fast', effort: null, weak: false });
  });
});

describe('groupModels', () => {
  it('groups codex-acp ids into one model per base with Auto first', () => {
    const families = groupModels(['gpt-5.5/high', 'gpt-5.5/low', 'gpt-5.5', 'gpt-5.5/medium', 'gpt-5.4-mini']);
    expect(families.map((f) => f.name)).toEqual(['GPT-5.5', 'GPT-5.4 Mini']);
    expect(families[0]!.variants.map((v) => v.effort)).toEqual([null, 'low', 'medium', 'high']);
    expect(families[1]!.variants).toEqual([{ id: 'gpt-5.4-mini', effort: null }]);
  });

  it('groups Cursor ids and shows their other settings as tags', () => {
    const families = groupModels(['claude-opus-5-5[context=300k,effort=high]', 'claude-opus-5-5[context=300k,effort=low]', 'default[]']);
    expect(families).toHaveLength(2);
    expect(families[0]).toMatchObject({ name: 'Claude Opus 5.5', tags: ['300k'] });
    expect(families[0]!.variants.map((v) => v.id)).toEqual(['claude-opus-5-5[context=300k,effort=low]', 'claude-opus-5-5[context=300k,effort=high]']);
    expect(families[1]).toMatchObject({ name: 'Default', variants: [{ id: 'default[]', effort: null }] });
  });

  it('treats a trailing level as part of the name when no other id shares the base', () => {
    expect(groupModels(['claude-high']).map((f) => [f.key, f.variants[0]!.effort])).toEqual([['claude-high', null]]);
    expect(groupModels(['o3-mini', 'o3-mini-high']).map((f) => f.variants.map((v) => v.effort))).toEqual([[null, 'high']]);
  });

  it('keeps the name the agent gave a model with a single id', () => {
    expect(groupModels([{ id: 'default', name: 'Default (recommended)' }, { id: 'opus' }]).map((f) => f.name)).toEqual(['Default (recommended)', 'Opus']);
  });
});

describe('pickVariant, familyOf, effortOf', () => {
  const families = groupModels(['gpt-5.5/low', 'gpt-5.5/medium', 'gpt-5.5/high', 'gpt-5.2', 'gpt-5.2/high']);

  it('keeps the chosen effort when the model has it, else Auto, then Medium', () => {
    expect(pickVariant(families[0]!, 'high')).toBe('gpt-5.5/high');
    expect(pickVariant(families[0]!, null)).toBe('gpt-5.5/medium');
    expect(pickVariant(families[1]!, 'low')).toBe('gpt-5.2');
  });

  it('finds the model and the effort of an id', () => {
    expect(familyOf(families, 'gpt-5.2/high')?.key).toBe('gpt-5.2');
    expect(effortOf(families, 'gpt-5.5/low')).toBe('low');
    expect(effortOf(families, 'gpt-5.2')).toBeNull();
    expect(familyOf(families, 'nope')).toBeNull();
  });

  it('labels efforts for the picker', () => {
    expect([null, 'low', 'xhigh'].map(effortLabel)).toEqual(['Auto', 'Low', 'Extra high']);
  });
});
