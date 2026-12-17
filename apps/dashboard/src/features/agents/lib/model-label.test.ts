import { describe, expect, it } from 'vitest';
import { formatModelLabel, humanizeModelName } from './model-label';

describe('humanizeModelName', () => {
  it('reads vendor ids as names', () => {
    expect(humanizeModelName('claude-opus-4-8')).toBe('Claude Opus 4.8');
    expect(humanizeModelName('claude-opus-5-5')).toBe('Claude Opus 5.5');
    expect(humanizeModelName('gpt-6.2-sol')).toBe('GPT-6.2 Sol');
    expect(humanizeModelName('gpt-5.3-codex')).toBe('GPT-5.3 Codex');
    expect(humanizeModelName('gemini-3.8-flash')).toBe('Gemini 3.8 Flash');
    expect(humanizeModelName('grok-4.7')).toBe('Grok 4.7');
    expect(humanizeModelName('kimi-k2.7-code')).toBe('Kimi K2.7 Code');
    expect(humanizeModelName('default')).toBe('Default');
  });
});

describe('formatModelLabel', () => {
  it('splits Cursor bracket settings into tags and keeps the exact id', () => {
    const id = 'grok-4.7[context=256k,reasoning_effort=high,fast=true]';
    expect(formatModelLabel(id)).toEqual({ id, name: 'Grok 4.7', tags: ['256k', 'high', 'fast'] });
  });

  it('drops settings that are off', () => {
    expect(formatModelLabel('claude-opus-5-5[context=300k,effort=medium,fast=false]')).toEqual({
      id: 'claude-opus-5-5[context=300k,effort=medium,fast=false]',
      name: 'Claude Opus 5.5',
      tags: ['300k', 'medium'],
    });
    expect(formatModelLabel('claude-sonnet-4[thinking=false,context=200k]').tags).toEqual(['200k']);
    expect(formatModelLabel('claude-opus-4-5[thinking=true]').tags).toEqual(['thinking']);
  });

  it('reads an empty bracket and a plain id', () => {
    expect(formatModelLabel('default[]')).toEqual({ id: 'default[]', name: 'Default', tags: [] });
    expect(formatModelLabel('gpt-6.2-sol')).toEqual({ id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', tags: [] });
  });

  it('leaves an id it cannot read as it is', () => {
    expect(formatModelLabel('weird[a=b').name).toBe('Weird[a=b');
    expect(formatModelLabel('')).toEqual({ id: '', name: '', tags: [] });
  });
});
