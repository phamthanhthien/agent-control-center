import { summarizeAgent, withEstimator, type AgentSummary, type BudgetItem, type TokenEstimator } from '@acc/core';
import type { PlanFacts, SyncResult } from '../commands/engine.js';

/*
 * Measures a sync plan. The plan comes from `syncRepo(..., { dryRun: true, detail: true })`: this module only reads the
 * files and facts it returns, per target, and never renders a file itself. What counts for an agent:
 *  - rules written as always-on files (and region files such as AGENTS.md): their whole text;
 *  - skills, and rules that are not always-on: name and description only (the agent loads the body when it uses them);
 *  - MCP tool descriptions: the ACC server's real tool list, plus a fixed estimate for each other server;
 *  - the session-start block (memory, profile, handoff): only for targets that have a session hook file in the plan.
 */

export type PlannedFile = SyncResult['files'][number];

/** Tokens charged for an MCP server whose tool list ACC cannot read (CodeGraph, Figma, ...). A guess, flagged `estimated`. */
export const UNKNOWN_SERVER_TOKENS = 800;

export const ACC_SERVER_IDS = ['agent-control-center', 'acc'];

export interface PlanInput {
  files: PlannedFile[];
  facts: PlanFacts;
  estimator?: TokenEstimator;
  /** Tokens and count of the ACC server's tool list. */
  accTools: { tokens: number; count: number };
  /** The session-start block, or null when injection is off for the workspace. */
  inject?: { profile: string; memory: string; handoff: string } | null;
  /** Reads `SKILL.md` of a skill folder outside the repo (a registry tool's skills). */
  readSkill?: (dir: string) => string | null;
  unknownServerTokens?: number;
  /** What a server's tool list costs natively, from the gateway catalog (`server id -> tokens`). A listed server is not `estimated`. */
  serverTokens?: Record<string, number>;
}

interface Frontmatter {
  has: boolean;
  values: Record<string, string>;
}

export function parseFrontmatter(text: string): Frontmatter {
  if (!text.startsWith('---')) return { has: false, values: {} };
  const end = text.indexOf('\n---', 3);
  if (end === -1) return { has: false, values: {} };
  const values: Record<string, string> = {};
  for (const line of text.slice(3, end).split('\n')) {
    const match = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = (match[2] ?? '').trim();
    if (value.startsWith('"')) {
      try {
        value = String(JSON.parse(value));
      } catch {
        // Keep the raw text.
      }
    }
    values[match[1] as string] = value;
  }
  return { has: true, values };
}

const MCP_FORMATS = new Set(['json-merge', 'toml-region', 'yaml-region']);

/** Folders more than one agent reads. `.agents/skills` is linked for Codex, and Cursor reads it too (see `skillLinkFiles`). */
const SHARED_DIRS: Record<string, string[]> = { '.agents/skills': ['codex', 'cursor'] };

/** The file is written for `target`, or sits in a folder `target` reads as well. */
function readsFile(file: PlannedFile, target: string): boolean {
  return file.targetId === target || (file.detail?.linkKind === 'dir' && (SHARED_DIRS[file.path]?.includes(target) ?? false));
}
const baseName = (file: string): string => file.slice(file.lastIndexOf('/') + 1);
const stem = (file: string): string => baseName(file).replace(/\.[^.]+$/, '');

function skillText(name: string, description: string): string {
  return `${name}\n${description}`;
}

interface Source {
  name: string;
  description: string;
}

/** Name and description of a skill file or folder, from its frontmatter. */
function skillSource(content: string, fallback: string): Source {
  const { values } = parseFrontmatter(content);
  return { name: values.name || fallback, description: values.description ?? '' };
}

export function planAgentBudgets(input: PlanInput): AgentSummary[] {
  const estimator = withEstimator(input.estimator);
  const facts = input.facts;
  const ruleIds = new Set(facts.ruleIds);
  const locked = new Set(facts.lockedRuleIds);
  const known = (name: string): boolean => name in facts.skillBundles;
  const bundleOf = (name: string): string => facts.skillBundles[name] ?? 'registry';
  const planned = input.files.filter((file) => file.detail);

  // `.acc/skills/<name>`: the folders every skill link points into.
  const skillSources = new Map<string, Source>();
  for (const file of planned) {
    const detail = file.detail;
    if (!detail || file.targetId !== 'acc') continue;
    const match = /^\.acc\/skills\/([^/]+)\/SKILL\.md$/.exec(file.path);
    if (match) skillSources.set(match[1] as string, skillSource(detail.content, match[1] as string));
    else if (detail.linkKind === 'dir' && detail.linkAbsolute && file.path.startsWith('.acc/skills/')) {
      const name = baseName(file.path);
      const text = input.readSkill?.(detail.linkTo as string);
      skillSources.set(name, text ? skillSource(text, name) : { name, description: '' });
    }
  }

  const summaries: AgentSummary[] = [];
  for (const target of facts.targets) {
    const items: BudgetItem[] = [];
    const seen = new Set<string>();
    const add = (entry: BudgetItem): void => {
      const key = `${entry.part}:${entry.kind}:${entry.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      items.push(entry);
    };
    const visibleSkills = new Set<string>();
    let hasMcp = false;
    let hasHooks = false;

    const addSkill = (name: string, description: string, extra: Partial<BudgetItem> = {}): void => {
      const isRule = ruleIds.has(name) && !known(name);
      add({
        part: 'skills',
        kind: isRule ? 'rule' : 'skill',
        id: name,
        name,
        tokens: estimator.estimate(skillText(name, description)),
        movable: isRule ? !locked.has(name) : known(name),
        ...(isRule ? {} : { bundle: bundleOf(name) }),
        ...extra,
      });
    };

    for (const file of planned) {
      const detail = file.detail;
      if (!detail || !readsFile(file, target)) continue;
      if (detail.format === 'hooks-merge') {
        hasHooks = true;
        continue;
      }
      if (detail.format && MCP_FORMATS.has(detail.format)) {
        hasMcp = true;
        continue;
      }
      if (detail.linkKind === 'dir') {
        // A link into `.acc/skills`: the whole folder, or one skill.
        const to = detail.linkTo ?? '';
        if (to === '.acc/skills') for (const name of skillSources.keys()) visibleSkills.add(name);
        else if (to.startsWith('.acc/skills/')) visibleSkills.add(baseName(to));
        continue;
      }
      if (file.path.startsWith('.claude/agents/')) {
        const name = stem(file.path).replace(/^acc-/, '');
        add({ part: 'skills', kind: 'agent', id: name, name, tokens: estimator.estimate(detail.content), movable: false });
        continue;
      }
      const fm = parseFrontmatter(detail.content);
      const isSkillFile = /(^|\/)SKILL\.md$/.test(file.path) || (baseName(file.path).startsWith('acc-skill-') && Boolean(fm.values.name));
      if (isSkillFile) {
        const dirName = /(^|\/)SKILL\.md$/.test(file.path) ? (file.path.split('/').slice(-2, -1)[0] ?? '') : '';
        const source = skillSource(detail.content, dirName || stem(file.path).replace(/^acc-skill-/, ''));
        // Kiro `inclusion: manual`: not in context until the user names it.
        if (fm.values.inclusion === 'manual') continue;
        addSkill(source.name, source.description, { path: file.path });
        continue;
      }
      // A rule file, or a region file that holds the text of several rules (AGENTS.md, CLAUDE.local.md).
      const linkId = detail.linkTo ? /^\.acc\/rules\/(.+)\.md$/.exec(detail.linkTo)?.[1] : undefined;
      const base = stem(file.path);
      const id = linkId ?? [base, base.replace(/^acc-/, '')].find((candidate) => ruleIds.has(candidate));
      const always = !fm.has || fm.values.alwaysApply === 'true' || fm.values.inclusion === 'always';
      if (always) {
        add({
          part: 'rules',
          kind: 'rule',
          id: id ?? file.path,
          name: id ?? file.path,
          tokens: estimator.estimate(detail.content),
          movable: id !== undefined && !locked.has(id),
          path: file.path,
        });
      } else if (id) {
        add({
          part: 'skills',
          kind: 'rule',
          id,
          name: id,
          tokens: estimator.estimate(skillText(id, fm.values.description ?? '')),
          movable: !locked.has(id),
          path: file.path,
        });
      }
    }

    for (const name of visibleSkills) {
      const source = skillSources.get(name);
      if (source) addSkill(name, source.description);
    }
    for (const skill of facts.externalSkills.filter((entry) => entry.target === target))
      add({
        part: 'skills',
        kind: 'skill',
        id: skill.name,
        name: skill.name,
        tokens: estimator.estimate(skillText(skill.name, skill.description)),
        movable: false,
        bundle: skill.bundle,
      });

    if (hasMcp) {
      const accOn = facts.servers.some((id) => ACC_SERVER_IDS.includes(id));
      if (accOn)
        add({
          part: 'mcp',
          kind: 'mcp-tools',
          id: 'agent-control-center',
          name: `ACC MCP (${input.accTools.count} tools)`,
          tokens: input.accTools.tokens,
          movable: false,
        });
      for (const id of facts.servers.filter((server) => !ACC_SERVER_IDS.includes(server))) {
        const listed = input.serverTokens?.[id];
        if (listed !== undefined) add({ part: 'mcp', kind: 'mcp-server', id, name: id, tokens: listed, movable: false });
        else
          add({ part: 'mcp', kind: 'mcp-server', id, name: id, tokens: input.unknownServerTokens ?? UNKNOWN_SERVER_TOKENS, movable: false, estimated: true });
      }
    }

    if (hasHooks && facts.gatewayLine)
      add({ part: 'skills', kind: 'stub', id: 'gateway', name: 'ACC gateway', tokens: estimator.estimate(facts.gatewayLine), movable: false });
    if (hasHooks && input.inject) {
      const { profile, memory, handoff } = input.inject;
      if (profile) add({ part: 'memory', kind: 'profile', id: 'profile', name: 'Project profile', tokens: estimator.estimate(profile), movable: false });
      if (memory) add({ part: 'memory', kind: 'memory', id: 'memory', name: 'Memories', tokens: estimator.estimate(memory), movable: false });
      if (handoff) add({ part: 'handoff', kind: 'handoff', id: 'handoff', name: 'Handoff', tokens: estimator.estimate(handoff), movable: false });
    }
    summaries.push(summarizeAgent(target, items));
  }
  return summaries;
}
