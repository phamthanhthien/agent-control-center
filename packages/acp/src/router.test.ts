import { describe, expect, it } from 'vitest';
import { routeMention } from './router.js';

const known = ['kiro', 'cursor', 'claude', 'codex', 'hermes'];

describe('routeMention', () => {
  it('routes a message that starts with @agent and removes the mention', () => {
    expect(routeMention('@cursor review what Kiro changed', known)).toEqual({ agent: 'cursor', text: 'review what Kiro changed' });
  });

  it('is not case sensitive and ignores leading spaces', () => {
    expect(routeMention('  @Kiro  fix the build', known)).toEqual({ agent: 'kiro', text: 'fix the build' });
  });

  it('keeps the line breaks of the rest of the message', () => {
    expect(routeMention('@claude plan this:\n- a\n- b', known)).toEqual({ agent: 'claude', text: 'plan this:\n- a\n- b' });
  });

  it('does not route a mention that is not at the start', () => {
    expect(routeMention('ask @cursor to look', known)).toEqual({ text: 'ask @cursor to look' });
  });

  it('leaves a name that is not an agent alone, so @types/node and @mentions of people stay text', () => {
    expect(routeMention('@types/node is out of date', known)).toEqual({ text: '@types/node is out of date' });
    expect(routeMention('@alice please look', known)).toEqual({ text: '@alice please look' });
  });

  it('does not take a longer word for an agent', () => {
    expect(routeMention('@kirosomething hi', known)).toEqual({ text: '@kirosomething hi' });
    expect(routeMention('@kiro-cli hi', known)).toEqual({ text: '@kiro-cli hi' });
  });

  it('knows an agent by its target name too', () => {
    expect(routeMention('@claude-code hi', known, { 'claude-code': 'claude' })).toEqual({ agent: 'claude', text: 'hi' });
  });

  it('routes only to agents it is given', () => {
    expect(routeMention('@codex run tests', ['kiro'])).toEqual({ text: '@codex run tests' });
  });

  it('reports a mention with nothing after it, so the page can ask for a message', () => {
    expect(routeMention('@cursor', known)).toEqual({ agent: 'cursor', text: '' });
    expect(routeMention('@cursor   ', known)).toEqual({ agent: 'cursor', text: '' });
  });

  it('accepts a colon or a comma after the name', () => {
    expect(routeMention('@cursor: check it', known)).toEqual({ agent: 'cursor', text: 'check it' });
    expect(routeMention('@cursor, check it', known)).toEqual({ agent: 'cursor', text: 'check it' });
  });
});
