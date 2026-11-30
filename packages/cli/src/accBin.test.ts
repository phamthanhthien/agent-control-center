import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { accBinPath } from './accBin.js';

const here = import.meta.dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [full] : [];
  });
}

describe('accBinPath', () => {
  it('points at packages/cli/bin/acc.js in a clone', () => {
    expect(accBinPath()).toBe(path.join(here, '..', 'bin', 'acc.js'));
    expect(existsSync(accBinPath())).toBe(true);
  });

  it('is the only module that builds that path from import.meta.url', () => {
    // A copy in a subfolder of src/ would resolve one level too deep in a clone and still work in the bundle.
    const offenders = sources(here)
      .filter((file) => file !== path.join(here, 'accBin.ts'))
      .filter((file) => readFileSync(file, 'utf8').includes("'../bin/acc.js'"));
    expect(offenders).toEqual([]);
  });
});
