import { describe, expect, it } from 'vitest';
import { diffLines, formatBytes, restoreCommand, writeStatusKind } from './config-files';

describe('restoreCommand', () => {
  it('leaves a plain path as it is', () => {
    expect(restoreCommand('/home/me/.cursor/mcp.json', '01M8RDAAMHZT0000000000000A')).toBe(
      'acc config restore /home/me/.cursor/mcp.json --id 01M8RDAAMHZT0000000000000A'
    );
    expect(restoreCommand('C:\\Users\\me\\.kiro\\settings\\mcp.json', 'abc')).toBe('acc config restore C:\\Users\\me\\.kiro\\settings\\mcp.json --id abc');
  });

  it('quotes a path a shell would split or expand', () => {
    expect(restoreCommand('/home/my name/mcp.json', 'abc')).toBe('acc config restore "/home/my name/mcp.json" --id abc');
    expect(restoreCommand('/home/$USER/mcp.json', 'abc')).toBe('acc config restore "/home/\\$USER/mcp.json" --id abc');
  });
});

describe('diffLines', () => {
  it('draws the header as meta and the changes after the first hunk', () => {
    const diff = [
      'Index: x',
      '===',
      '--- /home/me/mcp.json (01M8)',
      '+++ /home/me/mcp.json',
      '@@ -1,3 +1,3 @@',
      ' keep',
      '-old',
      '+new',
      '--- a sql comment',
      '',
    ].join('\n');
    expect(diffLines(diff)).toEqual([
      { kind: 'meta', text: 'Index: x' },
      { kind: 'meta', text: '===' },
      { kind: 'meta', text: '--- /home/me/mcp.json (01M8)' },
      { kind: 'meta', text: '+++ /home/me/mcp.json' },
      { kind: 'hunk', text: '@@ -1,3 +1,3 @@' },
      { kind: 'context', text: ' keep' },
      { kind: 'del', text: '-old' },
      { kind: 'add', text: '+new' },
      { kind: 'del', text: '--- a sql comment' },
    ]);
  });

  it('copes with Windows line endings and an empty diff', () => {
    expect(diffLines('@@ -1 +1 @@\r\n-a\r\n+b\r\n').map((line) => line.kind)).toEqual(['hunk', 'del', 'add']);
    expect(diffLines('')).toEqual([{ kind: 'meta', text: '' }]);
  });
});
describe('formatBytes and writeStatusKind', () => {
  it('formats sizes', () => {
    expect(formatBytes(812)).toBe('812 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('maps the write log status to a badge kind', () => {
    expect(writeStatusKind('refused')).toBe('error');
    expect(writeStatusKind('written')).toBe('synced');
    expect(writeStatusKind('unchanged')).toBe('disabled');
  });
});
