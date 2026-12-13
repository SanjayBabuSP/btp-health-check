import { auditAvailability } from './checks/availability';
import { auditData } from './checks/data';
import { auditDependencies } from './checks/dependencies';
import { auditErrors } from './checks/errors';
import { auditHygiene } from './checks/hygiene';
import { auditSecurity } from './checks/security';
import { loadAuditProject } from './project';
import { scoreAudit } from './score';
import {
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_IDS,
  type AuditCategoryId,
  type AuditFinding,
  type AuditOptions,
  type AuditReport,
} from './types';

/** Runs the CAP best-practices audit over a local project root. */
export function auditCapProject(root: string, options: AuditOptions = {}): AuditReport {
  const started = Date.now();
  const project = loadAuditProject(root);
  const categories = resolveCategories(options.categories);
  const findings: AuditFinding[] = [];

  if (categories.includes('dependencies')) {
    findings.push(...auditDependencies(project, options.now));
  }

  if (categories.includes('security')) {
    findings.push(...auditSecurity(project));
  }

  if (categories.includes('availability')) {
    findings.push(...auditAvailability(project));
  }

  if (categories.includes('error-handling')) {
    findings.push(...auditErrors(project));
  }

  if (categories.includes('data-correctness')) {
    findings.push(...auditData(project));
  }

  if (categories.includes('project-hygiene')) {
    findings.push(...auditHygiene(project));
  }

  const scored = scoreAudit(
    findings,
    AUDIT_CATEGORIES.filter((category) => categories.includes(category.id))
  );
  const cdsRange = project.dependencies['@sap/cds'] ?? project.devDependencies['@sap/cds'];

  return {
    tool: 'btp-health-check',
    generatedAt: new Date().toISOString(),
    root: project.root,
    score: scored.score,
    status: scored.status,
    categories: scored.categories,
    findings: sortFindings(scored.categories.flatMap((category) => category.findings)),
    summary: scored.summary,
    project: {
      name: stringValue(project.packageJson.name),
      version: stringValue(project.packageJson.version),
      cdsRange,
      cdsMajor: cdsRange ? parseMajor(cdsRange) : undefined,
      nodeEngine: stringValue(project.engines?.node),
      files: project.files.length,
      hasLockfile: project.packageLock !== undefined,
      hasTests: project.testFiles.length > 0,
      hasCi: project.ciFiles.length > 0,
    },
    warnings: project.warnings,
    durationMs: Date.now() - started,
  };
}

/** Validates and normalises a category filter. */
export function resolveCategories(
  categories: readonly AuditCategoryId[] | undefined
): AuditCategoryId[] {
  if (categories === undefined) {
    return [...AUDIT_CATEGORY_IDS];
  }

  if (categories.length === 0) {
    throw new Error('At least one audit category is required.');
  }

  const unknown = categories.filter((category) => !AUDIT_CATEGORY_IDS.includes(category));

  if (unknown.length > 0) {
    throw new Error(
      `Unknown audit categor${unknown.length === 1 ? 'y' : 'ies'} "${unknown.join(
        ', '
      )}". Use ${AUDIT_CATEGORY_IDS.join(', ')}.`
    );
  }

  return [...new Set(categories)];
}

function sortFindings(findings: AuditFinding[]): AuditFinding[] {
  const order: Record<AuditFinding['status'], number> = {
    fail: 0,
    warn: 1,
    pass: 2,
    info: 3,
    skip: 4,
  };

  return [...findings].sort((left, right) => order[left.status] - order[right.status]);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseMajor(range: string): number | undefined {
  const match = range.match(/(\d+)/);
  return match?.[1] ? Number(match[1]) : undefined;
}
