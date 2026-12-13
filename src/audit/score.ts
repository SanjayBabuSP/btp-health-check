import {
  AUDIT_CATEGORIES,
  type AuditCategoryDefinition,
  type AuditCategoryResult,
  type AuditCounts,
  type AuditFinding,
  type AuditFindingStatus,
} from './types';

/** Counts findings by status. */
export function countFindings(findings: AuditFinding[]): AuditCounts {
  const counts: AuditCounts = {
    pass: 0,
    warn: 0,
    fail: 0,
    info: 0,
    skip: 0,
    total: findings.length,
  };

  for (const finding of findings) {
    counts[finding.status] += 1;
  }

  return counts;
}

/** Scores one category from 0 to 100, or null when nothing is applicable. */
export function scoreCategory(findings: AuditFinding[]): number | null {
  const applicable = findings.filter(
    (finding) =>
      finding.weight > 0 &&
      (finding.status === 'pass' || finding.status === 'warn' || finding.status === 'fail')
  );
  const total = applicable.reduce((sum, finding) => sum + finding.weight, 0);

  if (total === 0) {
    return null;
  }

  const earned = applicable.reduce(
    (sum, finding) => sum + finding.weight * statusValue(finding.status),
    0
  );
  return Math.round((earned / total) * 100);
}

/** Groups findings into weighted category results and computes the overall score. */
export function scoreAudit(
  findings: AuditFinding[],
  categories: readonly AuditCategoryDefinition[] = AUDIT_CATEGORIES
): {
  score: number;
  status: 'pass' | 'warn' | 'fail';
  categories: AuditCategoryResult[];
  summary: AuditCounts;
} {
  const results = categories.map((category) => {
    const categoryFindings = findings.filter((finding) => finding.category === category.id);
    const score = scoreCategory(categoryFindings);
    const counts = countFindings(categoryFindings);

    return {
      ...category,
      score,
      status: categoryStatus(categoryFindings),
      counts,
      findings: categoryFindings,
    };
  });
  const scored = results.filter(
    (category): category is AuditCategoryResult & { score: number } => category.score !== null
  );
  const weight = scored.reduce((sum, category) => sum + category.weight, 0);
  const score =
    weight === 0
      ? 0
      : Math.round(
          scored.reduce((sum, category) => sum + category.score * category.weight, 0) / weight
        );

  return {
    score,
    status: overallStatus(findings),
    categories: results,
    summary: countFindings(findings),
  };
}

function statusValue(status: AuditFindingStatus): number {
  if (status === 'pass') {
    return 1;
  }

  return status === 'warn' ? 0.5 : 0;
}

function categoryStatus(findings: AuditFinding[]): 'pass' | 'warn' | 'fail' {
  if (findings.some((finding) => finding.status === 'fail')) {
    return 'fail';
  }

  return findings.some((finding) => finding.status === 'warn') ? 'warn' : 'pass';
}

function overallStatus(findings: AuditFinding[]): 'pass' | 'warn' | 'fail' {
  if (findings.some((finding) => finding.status === 'fail')) {
    return 'fail';
  }

  return findings.some((finding) => finding.status === 'warn') ? 'warn' : 'pass';
}
