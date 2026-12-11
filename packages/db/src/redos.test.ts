import { describe, expect, it } from 'vitest';
import { classifyTool } from './import/write.js';
import { stripManagedBlocks } from './memory/import.js';
import { exitCodeOf, normalizeCommand } from './memory/extract/slice.js';
import { scrub } from './memory/extract/llm.js';
import { cleanMemoryText } from './memory/text.js';

const BIG = 100_000;

function fast(run: () => unknown, ms = 500): void {
  const started = performance.now();
  run();
  expect(performance.now() - started).toBeLessThan(ms);
}

describe('normalizeCommand', () => {
  it('drops redirects and trailing display pipes', () => {
    expect(normalizeCommand('pnpm test 2>&1 | tail -5')).toBe('pnpm test');
    expect(normalizeCommand('cd /x && pnpm   test  2>&1')).toBe('pnpm test');
    expect(normalizeCommand('a | grep x | head -3')).toBe('a | grep x');
    expect(normalizeCommand('a | sort')).toBe('a | sort');
    expect(normalizeCommand('a|tail;b')).toBe('a|tail;b');
    expect(normalizeCommand('echo 2>&1x')).toBe('echox');
    expect(normalizeCommand('echo a2>&1')).toBe('echo a2>&1');
  });

  it('is linear on long blanks and pipes', () => {
    fast(() => normalizeCommand(`a${' '.repeat(BIG)}b`));
    fast(() => normalizeCommand(`a${' '.repeat(BIG)}2>x`));
    fast(() => normalizeCommand(`a${'| '.repeat(BIG)}`));
    fast(() => normalizeCommand(`${'cd x; '.repeat(BIG / 10)}y`));
  });
});

describe('exitCodeOf', () => {
  it('reads the usual forms', () => {
    expect(exitCodeOf('exit status: 2')).toBe(2);
    expect(exitCodeOf('boom\nprocess exited with code 130')).toBe(130);
    expect(exitCodeOf('exit code=1')).toBe(1);
    expect(exitCodeOf('exit status 4')).toBe(4);
    expect(exitCodeOf('ok')).toBeNull();
  });

  it('is linear on long blanks', () => {
    fast(() => exitCodeOf(`exit code${' '.repeat(BIG)}x`));
    fast(() => exitCodeOf(`${' '.repeat(BIG)}x`));
  });
});

describe('classifyTool mcp names', () => {
  it('splits mcp-server-tool names', () => {
    expect(classifyTool('mcp-github-create_issue', {}).mcp).toEqual({ server: 'github', tool: 'create_issue' });
    expect(classifyTool('MCP__github__create-issue', {}).mcp).toEqual({ server: 'github', tool: 'create-issue' });
    expect(classifyTool('mcp-github-', {}).mcp).toBeUndefined();
    expect(classifyTool('mcp-github--', {}).mcp).toEqual({ server: 'github', tool: '-' });
    expect(classifyTool('mcp-github', {}).mcp).toBeUndefined();
  });

  it('is linear on long separator runs', () => {
    fast(() => classifyTool(`mcp-a${'-'.repeat(BIG)}`, {}));
    fast(() => classifyTool(`mcp${'-'.repeat(BIG)}`, {}));
    fast(() => classifyTool(`mcp-${'a-'.repeat(BIG)}`, {}));
  });
});

describe('private blocks', () => {
  it('scrub and cleanMemoryText drop <private> blocks in any case', () => {
    expect(scrub('keep <PRIVATE>secret</private> keep')).toContain('[private omitted]');
    expect(scrub('keep <PRIVATE>secret</private> keep')).not.toContain('secret');
    expect(cleanMemoryText('Use pnpm. <private>token</private> Done.')).not.toContain('token');
  });

  it('are linear on many unclosed openers', () => {
    fast(() => scrub('<private>'.repeat(BIG)));
    fast(() => cleanMemoryText('<private>'.repeat(BIG), { truncate: true }));
  });
});

describe('stripManagedBlocks', () => {
  it('removes managed regions and comments, and cannot rebuild a comment from the leftovers', () => {
    expect(stripManagedBlocks('a<!-- acc:begin -->x<!-- keep? -->y<!--acc:end -->b<!-- c -->d')).toBe('abd');
    expect(stripManagedBlocks('a<!-- acc:begin -->x')).toBe('ax');
    expect(stripManagedBlocks('<!<!-- x -->-- y -->z')).not.toContain('<!--');
  });

  it('is linear on many begin markers without an end', () => {
    fast(() => stripManagedBlocks('<!-- acc:begin -->'.repeat(BIG / 10)));
    fast(() => stripManagedBlocks('<!--'.repeat(BIG)));
  });
});
