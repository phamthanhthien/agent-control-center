import { describe, expect, it } from 'vitest';
import { removeStatement } from './shorten.js';
import { splitStatements } from './statements.js';

const FRONT = '---\nid: style\ntitle: Style\nactivation: always\n---\n';

const idOf = (body: string, text: string): string => {
  const found = splitStatements('style', body).find((statement) => statement.text === text);
  if (!found) throw new Error(`no statement ${text}`);
  return found.id;
};

describe('removeStatement', () => {
  const body = '# Code\n\n- No console.log.\n- Never use any.\n- Be kind in reviews.\n';

  it('cuts one list item and leaves the frontmatter and the other statements alone', () => {
    const result = removeStatement(FRONT + body, 'style', idOf(body, 'Never use any.'));
    expect(result?.text).toBe(`${FRONT}# Code\n\n- No console.log.\n- Be kind in reviews.\n`);
    expect(result?.removed).toEqual(['- Never use any.']);
    expect(result?.startLine).toBe(9);
  });

  it('cuts a whole paragraph and the blank line that would be left twice', () => {
    const text = 'Keep it short.\n\nUse pnpm for every command\nin this repo.\n\nBe kind.\n';
    const result = removeStatement(text, 'style', idOf(text, 'Use pnpm for every command in this repo.'));
    expect(result?.text).toBe('Keep it short.\n\nBe kind.\n');
    expect(result?.removed).toEqual(['Use pnpm for every command', 'in this repo.']);
    expect(result?.startLine).toBe(3);
  });

  it('cuts a list item with its continuation lines but not the next item', () => {
    const text = '- First item\n  goes on here.\n- Second item.\n';
    const result = removeStatement(text, 'style', idOf(text, 'First item goes on here.'));
    expect(result?.text).toBe('- Second item.\n');
  });

  it('keeps CRLF line endings and a rule with no frontmatter', () => {
    const text = '- One.\r\n- Two.\r\n- Three.\r\n';
    expect(removeStatement(text, 'style', idOf(text, 'Two.'))?.text).toBe('- One.\r\n- Three.\r\n');
  });

  it('cuts the last statement of the file', () => {
    const text = '- One.\n- Two.\n';
    expect(removeStatement(text, 'style', idOf(text, 'Two.'))?.text).toBe('- One.\n');
    expect(removeStatement('- Only.\n', 'style', idOf('- Only.\n', 'Only.'))?.text).toBe('');
  });

  it('does not take statements that sit inside a code block or a comment', () => {
    const text = '<!-- - Hidden. -->\n- One.\n\n```\n- Two.\n```\n- Three.\n';
    const result = removeStatement(text, 'style', idOf(text, 'Three.'));
    expect(result?.text).toBe('<!-- - Hidden. -->\n- One.\n\n```\n- Two.\n```\n');
    expect(splitStatements('style', result?.text ?? '').map((statement) => statement.text)).toEqual(['One.']);
  });

  it('returns null for a statement the rule does not have', () => {
    expect(removeStatement(FRONT + body, 'style', 'style#0000000000')).toBeNull();
    expect(removeStatement(FRONT + body, 'other', idOf(body, 'Never use any.'))).toBeNull();
  });

  it('returns null when the same sentence is written twice, because one cut would leave it behind', () => {
    const text = '- Use pnpm.\n- Be kind.\n- Use pnpm.\n';
    expect(removeStatement(text, 'style', idOf(text, 'Use pnpm.'))).toBeNull();
  });

  it('returns null for a body longer than 600 lines', () => {
    const text = Array.from({ length: 700 }, (_, index) => `- Statement number ${index}.`).join('\n');
    expect(removeStatement(text, 'style', idOf(text, 'Statement number 3.'))).toBeNull();
  });
});
