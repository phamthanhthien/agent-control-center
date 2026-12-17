import { describe, expect, it } from 'vitest';
import { memoryExportFile } from './download';

describe('memoryExportFile', () => {
  it('names the file by format and repo', () => {
    expect(memoryExportFile('json')).toEqual({ name: 'acc-memory-all.json', mime: 'application/json;charset=utf-8' });
    expect(memoryExportFile('md', 'my-repo')).toEqual({ name: 'acc-memory-my-repo.md', mime: 'text/markdown;charset=utf-8' });
  });

  it('keeps odd characters of a repo id out of the file name', () => {
    expect(memoryExportFile('md', '../x y').name).toBe('acc-memory-.._x_y.md');
  });
});
