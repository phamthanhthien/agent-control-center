import { describe, expect, it } from 'vitest';
import { contentHash, parseRule, rulesForMode } from '@acc/core';
import { renderCursor } from './index.js';
import { renderKiro } from '../../kiro/src/index.js';
import { mergeAccRegion, renderAgentsMd } from '../../agents-md/src/index.js';
import { renderClaudeCode } from '../../claude-code/src/index.js';
import { renderCodex } from '../../codex/src/index.js';

const always = parseRule(
  `---
id: line-endings
title: Write LF
description: Normalize newlines.
activation: always
critical: true
---
Write LF.
`,
  'registry/rules/base/line-endings.md'
);

const glob = parseRule(
  `---
id: app-router
title: App Router
description: App directory conventions.
activation: glob
globs: ["apps/**/app/**/*.tsx"]
---
Use server components.
`,
  'registry/rules/next/app-router.md'
);

describe('target adapters', () => {
  it('renders Cursor mdc, Kiro steering, AGENTS.md, Claude and Codex', () => {
    const rules = rulesForMode([always, glob], 'files');
    const cursor = renderCursor(rules);
    expect(cursor[0]?.path).toBe('.cursor/rules/acc/line-endings.mdc');
    expect(cursor[0]?.content).toContain('alwaysApply: true');
    expect(cursor[1]?.content).toContain('globs: "apps/**/app/**/*.tsx"');

    expect(renderKiro(rules)[1]?.content.startsWith('---\ninclusion: fileMatch\n')).toBe(true);
    const agents = renderAgentsMd(rules, '0.0.1')[0];
    expect(agents?.content).toContain('<!-- acc:begin -->');
    expect(renderClaudeCode(rules).some((file) => file.path === 'CLAUDE.local.md' && file.content.includes('@AGENTS.md'))).toBe(true);
    expect(renderClaudeCode([glob])[1]?.content).toContain('paths:');
    expect(renderCodex(rules, '0.0.1')[0]?.path).toBe('AGENTS.override.md');
  });

  it('hashes rendered output so a hand edit is drift', () => {
    const file = renderCursor([always])[0];
    expect(file).toBeDefined();
    const expected = contentHash(file!.content);
    expect(contentHash(`${file!.content}\nedited`)).not.toBe(expected);
  });

  it('keeps hand-written text outside the AGENTS.md region', () => {
    const merged = mergeAccRegion('# Local\n\nkeep me\n', '# ACC\n');
    expect(merged.startsWith('# Local')).toBe(true);
    expect(merged).toContain('keep me');
    expect(merged).toContain('<!-- acc:end -->');
  });
});
