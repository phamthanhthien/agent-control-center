import { readFileSync } from 'node:fs';
import path from 'node:path';
import { markdownHeadings, readConstitution, type ConstitutionHeading } from './constitution.js';
import { loadProjectRules } from '../config/load.js';
import { scanWorkspace, type RepoFacts } from './scan.js';

export const RULE_TEMPLATE = `---
id: <kebab-case-id, unique across shared and project rules>
title: <short title>
description: <one line, required when activation is auto>
activation: glob        # always | glob | auto | manual
globs: ["src/**/*.ts"]  # required when activation is glob
tags: [<stack tags>]
enabled: false          # new drafts stay off until the owner reviews them
priority: 50
---

<One topic. Concrete conventions only: paths, names, commands, patterns the facts back up.
Link to the constitution instead of restating it: "see constitution §<heading>".>
`;

export const RULE_WRITING_INSTRUCTIONS = [
  'Write drafts to <ACC_HOME>/project/<workspace>/<rule-id>.md (default ~/.acc/project/<workspace>/), one topic per file. ACC only validates them (`acc lint`); you write them.',
  'Write concrete conventions only: directory names, path aliases, script names, naming and import patterns that the facts show. No generic advice.',
  'Do not restate the constitution. If a rule depends on a principle, link to it, for example "see constitution §III Services Boundary". `acc lint` warns when a rule repeats a constitution heading or a long paragraph.',
  'Do not repeat the text of existing project rules or of the existing steering files listed under existingGuidance; cover what they do not.',
  'Pick `activation` and `globs` from the facts: use `glob` with the real source folders for code conventions, `always` only for repo-wide facts that matter on every task, `manual` for reference material.',
  'Set `enabled: false` on every new draft. Never add secrets, tokens, URLs with credentials or env values.',
  'Do not edit files inside the repo being described. Only write under <ACC_HOME>/project/<workspace>/ (default ~/.acc/project/<workspace>/).',
  'After writing, run `acc lint` and fix every error. Warnings about the constitution mean the draft should link instead of repeat.',
].join('\n');

export interface RuleBrief {
  workspace: string;
  facts: RepoFacts;
  constitutionHeadings: ConstitutionHeading[];
  existingProjectRules: { id: string; title: string; activation: string; globs: string[]; enabled: boolean; sourcePath: string; headings: string[] }[];
  template: string;
  instructions: string;
}

/** Everything an agent needs to draft rules for one workspace. Facts are scanned live, so they are never stale. */
export function buildRuleBrief(root: string, workspaceId: string, repoPath: string): RuleBrief {
  const facts = scanWorkspace(repoPath, workspaceId);
  const constitution = readConstitution(repoPath);
  const existing = loadProjectRules(root).filter((rule) => rule.workspaceId === workspaceId);
  return {
    workspace: workspaceId,
    facts,
    constitutionHeadings: constitution ? markdownHeadings(constitution) : [],
    existingProjectRules: existing.map((rule) => ({
      id: rule.id,
      title: rule.title,
      activation: rule.activation,
      globs: rule.globs ?? [],
      enabled: rule.enabled,
      sourcePath: rule.sourcePath,
      headings: markdownHeadings(readFileSync(path.join(root, rule.sourcePath), 'utf8')).map((heading) => heading.text),
    })),
    template: RULE_TEMPLATE,
    instructions: RULE_WRITING_INSTRUCTIONS,
  };
}
