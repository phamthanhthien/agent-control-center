// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/* One bad import per structure rule in apps/web/eslint.config.mjs, and one good import that must stay clean. */

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// A dynamic import: the config sits outside src/, and the parent-import rule applies to this file too.
const { default: config, FEATURES } = (await import(pathToFileURL(path.join(webRoot, 'eslint.config.mjs')).href)) as {
  default: ESLint.Options['overrideConfig'];
  FEATURES: string[];
};
const eslint = new ESLint({ cwd: webRoot, overrideConfigFile: true, overrideConfig: config });

async function rules(file: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(webRoot, 'src', file) });
  return result.messages.filter((m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-syntax').map((m) => `${m.ruleId}: ${m.message}`);
}

const USE_CLIENT = "'use client';\n";

describe('web structure rules', () => {
  it('lists every folder of src/features in FEATURES', () => {
    const dir = path.join(webRoot, 'src/features');
    const found = existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name)
      : [];
    expect(found.filter((name) => !FEATURES.includes(name))).toEqual([]);
  });

  describe('no relative parent imports', () => {
    it.each(['lib/a.ts', 'components/common/a.tsx', 'features/memory/components/a.tsx', 'app/a/page.tsx'])('rejects ../ in %s', async (file) => {
      const found = await rules(file, "import { x } from '../b';\nexport const y = x;\n");
      expect(found.join('\n')).toContain('No relative parent imports');
    });
    it('allows ./ and @/', async () => {
      expect(await rules('lib/a.ts', "import { x } from './b';\nimport { z } from '@/lib/c';\nexport const y = [x, z];\n")).toEqual([]);
    });
  });

  describe('no feature imports another feature', () => {
    it('rejects the alias form', async () => {
      const found = await rules('features/memory/components/a.tsx', "import { x } from '@/features/sessions/components/b';\nexport const y = x;\n");
      expect(found.join('\n')).toContain("A feature never imports another feature (this is 'memory')");
    });
    it('rejects a relative path into another feature', async () => {
      const found = await rules('features/memory/components/a.tsx', "import { x } from '../../../sessions/components/b';\nexport const y = x;\n");
      expect(found.join('\n')).toContain('No relative parent imports');
    });
    it('rejects @/app from a feature', async () => {
      const found = await rules('features/memory/lib/a.ts', "import { x } from '@/app/layout';\nexport const y = x;\n");
      expect(found.join('\n')).toContain('never imports @/app');
    });
    it('allows the own feature, shared code and packages', async () => {
      const code =
        "import { a } from '@/features/memory/lib/a';\nimport { b } from '@/lib/b';\nimport { c } from '@/components/common/c';\nimport { d } from '@acc/ui/components/button';\nexport const y = [a, b, c, d];\n";
      expect(await rules('features/memory/components/a.tsx', code)).toEqual([]);
    });
  });

  describe('components/ and lib/ never import features/ or app/', () => {
    it.each(['components/common/a.tsx', 'components/layout/a.tsx', 'lib/a.ts', 'lib/server/a.ts'])('rejects @/features in %s', async (file) => {
      const found = await rules(file, "import { x } from '@/features/memory/lib/a';\nexport const y = x;\n");
      expect(found.join('\n')).toContain('components/ and lib/ are shared');
    });
    it('rejects @/app from lib', async () => {
      const found = await rules('lib/a.ts', "import { x } from '@/app/layout';\nexport const y = x;\n");
      expect(found.join('\n')).toContain('components/ and lib/ are shared');
    });
    it('lets app/ import any feature', async () => {
      const code = "import { a } from '@/features/memory/components/a';\nimport { b } from '@/features/sessions/components/b';\nexport default [a, b];\n";
      expect(await rules('app/memory/page.tsx', code)).toEqual([]);
    });
  });

  describe("a 'use client' file only imports types from server/", () => {
    const file = 'features/memory/components/a.tsx';
    it('rejects a named value import', async () => {
      const found = await rules(file, `${USE_CLIENT}import { read } from '@/features/memory/server/memory';\nexport const y = read;\n`);
      expect(found.join('\n')).toContain("A 'use client' file may only `import type` from a server/ file");
    });
    it('rejects a shared server module too', async () => {
      const found = await rules('components/common/a.tsx', `${USE_CLIENT}import { read } from '@/lib/server/dashboard';\nexport const y = read;\n`);
      expect(found.join('\n')).toContain("A 'use client' file may only `import type` from a server/ file");
    });
    it('rejects a default and a namespace import', async () => {
      const a = await rules(file, `${USE_CLIENT}import read from '@/features/memory/server/memory';\nexport const y = read;\n`);
      const b = await rules(file, `${USE_CLIENT}import * as m from '@/features/memory/server/memory';\nexport const y = m;\n`);
      expect(a).toHaveLength(1);
      expect(b).toHaveLength(1);
    });
    it('allows import type, all-inline-type imports and the actions file', async () => {
      const code = `${USE_CLIENT}import type { A } from '@/features/memory/server/memory';\nimport { type B } from '@/features/memory/server/memory';\nimport { save } from '@/features/memory/server/actions';\nimport { go } from '@/lib/server/actions';\nexport const y = [save, go] as [unknown, unknown, A?, B?];\n`;
      expect(await rules(file, code)).toEqual([]);
    });
    it('does not apply to a file without the directive', async () => {
      expect(await rules('features/memory/components/b.tsx', "import { read } from '@/features/memory/server/memory';\nexport const y = read;\n")).toEqual([]);
    });
  });
});
