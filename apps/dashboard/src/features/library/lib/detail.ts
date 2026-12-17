import { renderMarkdown } from '@/lib/markdown';
import type { RuleDetail, SkillDetail, TargetKey } from '@/services/api/types';
import type { RuleDetailReport, SkillDetailReport } from '@acc/server-client/browser';

/* The rule and skill pages read the server's reports (GET /api/v1/library/rules/:id, /skills/:id) and show them the way
   apps/web's registry reads shape them: the body as HTML, the file roles as sentences. */

const ROLE: Record<SkillDetailReport['files'][number]['role'], string> = {
  instructions: 'Instructions and frontmatter',
  template: 'Template',
  script: 'Script (run by the agent)',
  reference: 'Reference',
  asset: 'Asset',
};

export function toRuleDetail(report: RuleDetailReport): RuleDetail {
  const { body, workspaces, receiving, checks, history, rulesVersion, ...rule } = report;
  return {
    rule: { ...rule, applied: rule.applied as TargetKey[], targetRows: rule.targetRows as RuleDetail['rule']['targetRows'], bodyHtml: renderMarkdown(body) },
    rulesVersion,
    workspaces,
    receiving,
    checks,
    history,
  };
}

export function toSkillDetail(report: SkillDetailReport): SkillDetail {
  return {
    skill: {
      name: report.name,
      description: report.description,
      invocation: report.invocation,
      tags: report.tags,
      scope: report.scope,
      path: report.path,
      group: report.group,
    },
    bodyHtml: renderMarkdown(report.body),
    files: report.files.map((file) => ({
      path: file.path,
      role: ROLE[file.role],
      bytes: file.bytes,
      script: file.role === 'script',
      always: file.path === 'SKILL.md',
    })),
    totalBytes: report.totalBytes,
    delivery: report.delivery as SkillDetail['delivery'],
    rulesVersion: report.rulesVersion,
    folder: report.folder,
    usage: report.usage,
  };
}
