import { describe, expect, it } from 'vitest';
import { diagramFile, selectedDiagram } from './archify';

const page = {
  overview: { file: 'overview.html', builtAt: '2026-12-01T00:00:00Z' },
  repos: [
    { id: 'api', file: 'api.html', builtAt: '2026-12-01T00:00:00Z' },
    { id: 'web', file: 'web.html', builtAt: null },
  ],
};

describe('selectedDiagram', () => {
  it('follows ?repo= only for a registered workspace', () => {
    expect(selectedDiagram(page, 'api')).toBe('api');
    expect(selectedDiagram(page, 'web')).toBe('web');
    expect(selectedDiagram(page, 'nope')).toBe('overview');
    expect(selectedDiagram(page, undefined)).toBe('overview');
    expect(selectedDiagram(page, '')).toBe('overview');
  });
});

describe('diagramFile', () => {
  it('is the overview file, or the file of a built workspace', () => {
    expect(diagramFile(page, 'overview')).toBe('overview.html');
    expect(diagramFile(page, 'api')).toBe('api.html');
  });

  it('is null for what is not built', () => {
    expect(diagramFile(page, 'web')).toBeNull();
    expect(diagramFile({ ...page, overview: null }, 'overview')).toBeNull();
    expect(diagramFile(page, 'nope')).toBeNull();
  });
});
