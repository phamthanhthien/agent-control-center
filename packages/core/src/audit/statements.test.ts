import { describe, expect, it } from 'vitest';
import { splitStatements, statementId } from './statements.js';

const BODY = `# Commits

Use Conventional Commits.
Keep the subject short.

- Never use --no-verify.
- Write tests for every fix,
  including the small ones.
  1. Nested step one
  2. Nested step two

\`\`\`sh
git commit -m "feat: not a statement"
\`\`\`

## Style

Comments in English.
`;

describe('splitStatements', () => {
  it('takes each list item and each paragraph, and skips headings and code blocks', () => {
    const statements = splitStatements('commit-rules', BODY);
    expect(statements.map((item) => item.text)).toEqual([
      'Use Conventional Commits. Keep the subject short.',
      'Never use --no-verify.',
      'Write tests for every fix, including the small ones.',
      'Nested step one',
      'Nested step two',
      'Comments in English.',
    ]);
    expect(statements.map((item) => item.heading)).toEqual(['Commits', 'Commits', 'Commits', 'Commits', 'Commits', 'Style']);
  });

  it('gives ids of the form <rule id>#<10 hex characters>', () => {
    for (const item of splitStatements('commit-rules', BODY)) expect(item.id).toMatch(/^commit-rules#[0-9a-f]{10}$/);
  });

  it('keeps an id when statements are reordered and changes it when the text changes', () => {
    const a = splitStatements('r', '- First thing.\n- Second thing.\n');
    const b = splitStatements('r', '- Second thing.\n- First thing.\n');
    expect(new Map(a.map((item) => [item.text, item.id]))).toEqual(new Map(b.map((item) => [item.text, item.id])));
    const edited = splitStatements('r', '- First thing!\n- Second thing.\n');
    expect(edited.find((item) => item.text === 'Second thing.')?.id).toBe(a.find((item) => item.text === 'Second thing.')?.id);
    expect(edited.find((item) => item.text === 'First thing!')?.id).not.toBe(a.find((item) => item.text === 'First thing.')?.id);
  });

  it('ignores whitespace differences, line ending style and the rule id of other rules', () => {
    expect(statementId('r', 'Use  pnpm.\n')).toBe(statementId('r', 'Use pnpm.'));
    expect(splitStatements('r', 'One\r\ntwo\r\n')[0]?.text).toBe('One two');
    expect(statementId('a', 'x y')).not.toBe(statementId('b', 'x y'));
    expect(statementId('a', 'x y').split('#')[1]).toBe(statementId('b', 'x y').split('#')[1]);
  });

  it('skips code blocks fenced with tildes or longer fences, and an unclosed fence runs to the end', () => {
    expect(splitStatements('r', '~~~\nnot this\n~~~\nThis.\n').map((item) => item.text)).toEqual(['This.']);
    expect(splitStatements('r', '````md\n```\ninner\n```\n````\nAfter.\n').map((item) => item.text)).toEqual(['After.']);
    expect(splitStatements('r', 'Before.\n```\nnever closed\nstill code\n').map((item) => item.text)).toEqual(['Before.']);
  });

  it('drops empty lines, rules, html comments and a repeated statement, and strips task boxes and quote marks', () => {
    const text = '<!-- note -->\n---\n- [ ] Do it.\n- [x] Do it.\n> Quoted rule.\n\n***\n';
    expect(splitStatements('r', text).map((item) => item.text)).toEqual(['Do it.', 'Quoted rule.']);
    expect(splitStatements('r', '')).toEqual([]);
    expect(splitStatements('r', '# Only a heading\n\n---\n')).toEqual([]);
  });

  it('keeps Vietnamese text as written', () => {
    const [item] = splitStatements('r', '- Luôn dùng pnpm.\n');
    expect(item?.text).toBe('Luôn dùng pnpm.');
  });
});

it('removes comment openers formed by joining fragments', () => {
  expect(splitStatements('rule', 'Keep <!<!--hidden-->--secret-->this').map((item) => item.text)).toEqual(['Keep this']);
});
