import { describe, expect, it } from 'vitest';
import { SEED_MAX_BYTES, buildReplay, buildSideSeed } from './side.js';

const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

describe('side chat seed', () => {
  const turns = [
    { turn: 1, prompt: 'add a login page', reply: 'Added src/login.tsx' },
    { turn: 2, prompt: 'make the button blue', reply: 'Done, the button uses the primary colour.' },
    { turn: 3, prompt: 'run the tests', reply: '' },
  ];
  const files = [
    { path: 'src/login.tsx', status: 'A' },
    { path: 'src/button.tsx', status: 'M' },
  ];

  it('holds the title, the turns and the changed files, and says the chat is read-only', () => {
    const seed = buildSideSeed({ title: 'Login page', turns, files });
    expect(seed).toMatch(/read-only/i);
    expect(seed).toContain('Login page');
    expect(seed).toContain('add a login page');
    expect(seed).toContain('Added src/login.tsx');
    expect(seed).toContain('run the tests');
    expect(seed).toContain('A src/login.tsx');
    expect(seed).toContain('M src/button.tsx');
  });

  it('keeps only the last 3 turns', () => {
    const more = [{ turn: 1, prompt: 'ancient', reply: 'old' }, ...turns];
    const seed = buildSideSeed({ title: 't', turns: more, files: [] });
    expect(seed).not.toContain('ancient');
    expect(seed).toContain('add a login page');
  });

  it('copes with no title, no turns and no files', () => {
    const seed = buildSideSeed({ title: null, turns: [], files: [] });
    expect(seed.length).toBeGreaterThan(0);
    expect(bytes(seed)).toBeLessThanOrEqual(SEED_MAX_BYTES);
  });

  it('never goes over 3 KB, whatever the input, and keeps the title', () => {
    const long = 'x'.repeat(5000);
    const manyFiles = Array.from({ length: 400 }, (_, i) => ({ path: `src/some/deep/folder/file-${i}.ts`, status: 'M' }));
    const seed = buildSideSeed({
      title: `Title ${long}`,
      turns: [1, 2, 3].map((n) => ({ turn: n, prompt: long, reply: long })),
      files: manyFiles,
    });
    expect(SEED_MAX_BYTES).toBe(3072);
    expect(bytes(seed)).toBeLessThanOrEqual(3072);
    expect(seed).toContain('Title ');
  });

  it('counts bytes, not characters, so wide text still fits', () => {
    const wide = 'đ'.repeat(3000);
    const seed = buildSideSeed({ title: wide, turns: [{ turn: 1, prompt: wide, reply: wide }], files: [{ path: `${wide}.ts`, status: 'M' }] });
    expect(bytes(seed)).toBeLessThanOrEqual(3072);
    expect(seed).not.toContain('\uFFFD');
  });

  it('says how many changed files are not listed', () => {
    const manyFiles = Array.from({ length: 80 }, (_, i) => ({ path: `f${i}.ts`, status: 'M' }));
    const seed = buildSideSeed({ title: 't', turns: [], files: manyFiles });
    expect(seed).toContain('f0.ts');
    expect(seed).not.toContain('f79.ts');
    expect(seed).toMatch(/50 more/);
  });
});

describe('side thread replay', () => {
  it('is empty for an empty thread', () => {
    expect(buildReplay([])).toBe('');
  });

  it('puts the earlier messages in order and keeps the newest when it must cut', () => {
    const messages = [
      { role: 'user' as const, text: 'old question' },
      { role: 'agent' as const, text: 'old answer' },
      { role: 'user' as const, text: 'new question' },
      { role: 'agent' as const, text: 'new answer' },
    ];
    const text = buildReplay(messages);
    expect(text.indexOf('old question')).toBeLessThan(text.indexOf('new answer'));
    const cut = buildReplay([{ role: 'user', text: 'a'.repeat(5000) }, ...messages], 600);
    expect(bytes(cut)).toBeLessThanOrEqual(600);
    expect(cut).toContain('new answer');
    expect(cut).not.toContain('a'.repeat(500));
  });
});
