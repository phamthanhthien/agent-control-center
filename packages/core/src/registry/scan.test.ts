import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanWorkspace } from './scan.js';

let repo: string;

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), 'acc-scanfacts-'));
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

function put(name: string, text: string): void {
  const file = path.join(repo, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

describe('scanWorkspace facts the rules audit reads', () => {
  it('lists the non-comment lines of the root .gitattributes, with either line ending', () => {
    expect(scanWorkspace(repo, 'app').gitattributes).toEqual([]);
    put('.gitattributes', '# line endings\r\n\r\n* text=auto eol=lf\r\n  *.png binary  \n');
    expect(scanWorkspace(repo, 'app').gitattributes).toEqual(['* text=auto eol=lf', '*.png binary']);
  });

  it('lists the ESLint rules a JSON config turns on, not the ones it turns off', () => {
    put(
      '.eslintrc.json',
      JSON.stringify({
        root: true,
        rules: { 'no-console': 'error', 'no-debugger': ['warn'], eqeqeq: ['off'], 'no-alert': 0, semi: 'off', 'no-var': 2, curly: ['error', 'all'] },
      })
    );
    const { eslint } = scanWorkspace(repo, 'app');
    expect(eslint.files).toEqual(['.eslintrc.json']);
    expect(eslint.options.rules).toEqual(['curly', 'no-console', 'no-debugger', 'no-var']);
    expect(eslint.options.root).toBe(true);
  });

  it('reads rules from package.json#eslintConfig and lists none for a flat config', () => {
    put('package.json', JSON.stringify({ name: 'x', eslintConfig: { rules: { 'no-console': 'error' } } }));
    const fromPackage = scanWorkspace(repo, 'app').eslint;
    expect(fromPackage.files).toEqual(['package.json#eslintConfig']);
    expect(fromPackage.options.rules).toEqual(['no-console']);
    rmSync(path.join(repo, 'package.json'));
    put('eslint.config.mjs', 'export default [];\n');
    const flat = scanWorkspace(repo, 'app').eslint;
    expect(flat.files).toEqual(['eslint.config.mjs']);
    expect(flat.options.rules).toBeUndefined();
  });

  it('names commitlint as tooling', () => {
    put('package.json', JSON.stringify({ name: 'x', devDependencies: { '@commitlint/cli': '^19.0.0' } }));
    expect(scanWorkspace(repo, 'app').root?.tooling).toEqual(['commitlint']);
  });
});
