import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { speckitInstall } from './speckit.js';

const root = process.cwd();
const presetDir = path.join(root, 'registry/speckit/preset');
const extensionDir = path.join(root, 'registry/speckit/extensions/security-review');

function hasSpecify(): boolean {
  try {
    // Same limit as speckitStatus: under a full parallel run the Python start-up alone took up to 5.8 s.
    execFileSync('specify', ['--version'], { stdio: 'ignore', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

describe('registry/speckit/preset/preset.yml', () => {
  it('has what `specify preset add --dev` requires, and a template file that exists', () => {
    const manifest = parse(readFileSync(path.join(presetDir, 'preset.yml'), 'utf8')) as {
      schema_version: string;
      preset: Record<string, string>;
      requires: { speckit_version: string };
      provides: { templates: { type: string; name: string; file: string }[] };
    };
    expect(manifest.schema_version).toBe('1.0');
    for (const field of ['id', 'name', 'version', 'description']) expect(typeof manifest.preset[field]).toBe('string');
    expect(manifest.preset.id).toMatch(/^[a-z0-9-]+$/);
    expect(manifest.requires.speckit_version.trim()).not.toBe('');
    expect(manifest.provides.templates.length).toBeGreaterThan(0);
    for (const template of manifest.provides.templates) {
      expect(['template', 'command', 'script']).toContain(template.type);
      expect(existsSync(path.join(presetDir, template.file))).toBe(true);
    }
  });

  it('security-review has what `specify extension add --dev` requires', () => {
    const manifest = parse(readFileSync(path.join(extensionDir, 'extension.yml'), 'utf8')) as {
      schema_version: string;
      extension: Record<string, string>;
      requires: { speckit_version: string };
      provides: { commands: { name: string; file: string }[] };
    };
    expect(manifest.schema_version).toBe('1.0');
    for (const field of ['id', 'name', 'version', 'description']) expect(typeof manifest.extension[field]).toBe('string');
    expect(manifest.extension.id).toMatch(/^[a-z0-9-]+$/);
    expect(manifest.requires.speckit_version.trim()).not.toBe('');
    expect(manifest.provides.commands.length).toBeGreaterThan(0);
    for (const command of manifest.provides.commands) {
      expect(command.name).toMatch(new RegExp(`^speckit\\.${manifest.extension.id}\\.[a-z0-9-]+$`));
      expect(existsSync(path.join(extensionDir, command.file))).toBe(true);
    }
  });

  it.skipIf(!hasSpecify())(
    'installs through `acc speckit install` in a temp repo',
    () => {
      process.env.SPECIFY_TELEMETRY = '0';
      process.env.DO_NOT_TRACK = '1';
      const repo = mkdtempSync(path.join(tmpdir(), 'acc-preset-'));
      execFileSync('git', ['init', '-q'], { cwd: repo });
      const output = speckitInstall(repo, root);
      expect(output).toContain("Preset 'ACC constitution'");
      expect(output).toContain('installed');
      expect(output).toContain('Extension installed successfully');
      expect(existsSync(path.join(repo, '.specify/extensions/security-review/extension.yml'))).toBe(true);
      expect(existsSync(path.join(repo, '.specify'))).toBe(true);
    },
    // Real Spec Kit: a version check, then init, preset add and extension add, each 3-8 s under a full parallel run.
    180_000
  );
});
