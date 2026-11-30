import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { doctorRoot } from '../commands/engine.js';

function temp(): string {
  return mkdtempSync(path.join(tmpdir(), 'acc-doctor-root-'));
}

function makeRoot(dir: string): string {
  mkdirSync(path.join(dir, 'registry'), { recursive: true });
  writeFileSync(path.join(dir, 'acc.config.yaml'), 'schemaVersion: 1\n');
  return dir;
}

/** `<base>/node_modules/@phamthanhthien/acc/{dist,pack}` like an npm install. */
function installed(): { from: string; pack: string } {
  const pkg = path.join(temp(), 'node_modules', '@phamthanhthien', 'acc');
  mkdirSync(path.join(pkg, 'dist'), { recursive: true });
  return { from: pathToFileURL(path.join(pkg, 'dist', 'index.js')).href, pack: makeRoot(path.join(pkg, 'pack')) };
}

function machine(accPath: string): NodeJS.ProcessEnv {
  const home = temp();
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\naccPath: ${JSON.stringify(accPath)}\n`);
  return { ACC_HOME: home };
}

describe('acc doctor root line', () => {
  it('reports the packaged root as ok', () => {
    const { from, pack } = installed();
    expect(doctorRoot(temp(), { packagedFrom: from, env: { ACC_HOME: temp() } })).toEqual([`ok root ${pack} (from packaged pack/)`]);
  });

  it('warns when machine.yaml points at another registry than the installed package', () => {
    const { from } = installed();
    const clone = makeRoot(temp());
    const lines = doctorRoot(temp(), { packagedFrom: from, env: machine(clone) });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^warn root .* \(from machine\.yaml accPath\), not the registry packaged with this install/);
    expect(lines[0]).toContain(clone);
  });

  it('is ok when machine.yaml points at the packaged pack/ itself', () => {
    const { from, pack } = installed();
    expect(doctorRoot(temp(), { packagedFrom: from, env: machine(pack) })).toEqual([
      `ok root ${pack} (from machine.yaml accPath), the registry packaged with this install`,
    ]);
  });

  it('does not warn for an explicit --registry', () => {
    const { from } = installed();
    const dir = makeRoot(temp());
    expect(doctorRoot(temp(), { packagedFrom: from, env: { ACC_HOME: temp(), ACC_REGISTRY: dir } })).toEqual([`ok root ${dir} (from ACC_REGISTRY)`]);
  });

  it('does not warn in a clone that has no installed package', () => {
    const clone = makeRoot(temp());
    const lines = doctorRoot(temp(), { packagedFrom: pathToFileURL(path.join(temp(), 'dist', 'x.js')).href, env: machine(clone) });
    expect(lines).toEqual([`ok root ${clone} (from machine.yaml accPath)`]);
  });
});
