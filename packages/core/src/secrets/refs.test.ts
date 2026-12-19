import { describe, expect, it } from 'vitest';
import {
  looksLikeCredentialKey,
  redactSecretText,
  redactSecretValues,
  secretNameFor,
  secretRef,
  secretRefNames,
  secretRefNamesOf,
  substituteSecretRefs,
  validSecretName,
} from './refs.js';

describe('secret references', () => {
  it('validates names as kebab-case ids', () => {
    expect(['github-token', 'oauth-figma', 'a1'].every(validSecretName)).toBe(true);
    expect(['', 'Github', 'a_b', '-a', 'a-', 'a--b', 'a/b', '../x', 'x'.repeat(65)].some(validSecretName)).toBe(false);
  });

  it('finds the references of a string and of a map, without repeats', () => {
    expect(secretRef('a-b')).toBe('${secret:a-b}');
    expect(secretRefNames('Bearer ${secret:tok} and ${secret:tok} and ${secret:other} and ${secret:Bad}')).toEqual(['tok', 'other']);
    expect(secretRefNamesOf({ A: '${secret:x}', B: 'plain', C: '${secret:y}${secret:x}' })).toEqual(['x', 'y']);
    expect(secretRefNamesOf(undefined)).toEqual([]);
  });

  it('substitutes references and reports the missing ones, leaving them as written', () => {
    const found: Record<string, string> = { tok: 'abc123456' };
    const result = substituteSecretRefs({ AUTH: 'Bearer ${secret:tok}', GONE: '${secret:gone}', PLAIN: 'x' }, (name) => found[name] ?? null);
    expect(result.values).toEqual({ AUTH: 'Bearer abc123456', GONE: '${secret:gone}', PLAIN: 'x' });
    expect(result.missing).toEqual(['gone']);
  });

  it('does not treat a replacement value as a pattern', () => {
    const result = substituteSecretRefs({ A: '${secret:x}' }, () => 'a$&b$1');
    expect(result.values.A).toBe('a$&b$1');
  });

  it('redacts resolved values of 8 characters or more, longest first', () => {
    const secrets = [
      { name: 'short', value: 'abc' },
      { name: 'inner', value: 'hunter22' },
      { name: 'outer', value: 'hunter22-extra' },
    ];
    expect(redactSecretText('abc hunter22-extra and hunter22', secrets)).toBe('abc [secret:outer] and [secret:inner]');
  });

  it('redacts strings deep inside a result and leaves keys and other values alone', () => {
    const secrets = [{ name: 'tok', value: 'sekret-value' }];
    const input = {
      isError: false,
      content: [
        { type: 'text', text: 'token=sekret-value' },
        { type: 'resource', resource: { text: 'x sekret-value' } },
      ],
      n: 3,
      'sekret-value': 1,
    };
    const out = redactSecretValues(input, secrets);
    expect(out).toEqual({
      isError: false,
      content: [
        { type: 'text', text: 'token=[secret:tok]' },
        { type: 'resource', resource: { text: 'x [secret:tok]' } },
      ],
      n: 3,
      'sekret-value': 1,
    });
    expect(input.content[0]?.text).toBe('token=sekret-value');
    expect(redactSecretValues(input, [])).toBe(input);
  });

  it('knows credential keys and builds valid secret names', () => {
    expect(['GITHUB_PERSONAL_ACCESS_TOKEN', 'api-key', 'Authorization', 'DB_PASSWORD', 'CLIENT_SECRET'].every(looksLikeCredentialKey)).toBe(true);
    expect(['LOG_LEVEL', 'FIXTURE_TELEMETRY', 'HOME'].some(looksLikeCredentialKey)).toBe(false);
    expect(secretNameFor('github', 'GITHUB_TOKEN')).toBe('github-github-token');
    expect(validSecretName(secretNameFor('Weird Server!', '__X__'))).toBe(true);
    expect(validSecretName(secretNameFor('s'.repeat(80), 'K'.repeat(80)))).toBe(true);
  });
});
