import type { AuditFinding, AuditReport } from '../audit/types';
import { CAP_BEST_PRACTICES_URL } from '../audit/types';
import type { CfAssessmentReport, CfCheck } from '../cf/types';
import type { DestinationCheck, DestinationReport } from '../destination/types';
import type { DriftFinding, DriftReport } from '../drift/types';
import type { DevUser } from '../dev-users/users';
import type { HealthCheck, ProjectHealthReport } from '../health/project';
import type { I18nFinding, I18nReport } from '../i18n/check';
import type { DiffFinding, DiffReport } from '../odata/diff';
import type { MemoryAnalysis } from '../memory/types';
import { PLUGIN_NAME } from '../meta';
import type { FindingStatus, Report, ReportFinding, ReportSummary } from './types';
import { packageVersion } from './version';

const REPO = `https://github.com/SanjayBabuSP/${PLUGIN_NAME}`;
const README_DOCS = `${REPO}#`;
const CF_DOCS = `${REPO}/blob/main/docs/05-reference/CF_ASSESSMENT.md#`;
const AUDIT_DOCS = `${REPO}/blob/main/docs/05-reference/AUDIT.md#`;

/** Shared options for every adapter. */
export interface AdapterOptions {
  command?: string;
  version?: string;
  subject?: string;
  target?: Report['target'];
  warnings?: string[];
  generatedAt?: string;
  durationMs?: number;
}

/** Converts the Cloud Foundry app/space assessment into the envelope. */
export function fromCfAssessment(
  report: CfAssessmentReport,
  options: AdapterOptions = {}
): Report<Record<string, unknown>> {
  const findings = report.checks.map(cfFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? report.command,
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target ?? {
      apiUrl: report.target.apiUrl,
      org: report.target.org,
      space: report.target.space,
    },
    subject: options.subject ?? report.app ?? String(report.details?.name ?? 'space'),
    status: report.status,
    summary: summarize(findings),
    findings,
    data: report.details ?? {},
    warnings: options.warnings ?? report.target.warnings,
    durationMs: options.durationMs,
  };
}

/** Converts a CAP best-practices audit into the envelope. */
export function fromAuditReport(
  report: AuditReport,
  options: AdapterOptions = {}
): Report<{
  score: number;
  categories: AuditReport['categories'];
  project: AuditReport['project'];
  source: string;
}> {
  const findings = report.findings.map(auditFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'audit',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? report.root,
    status: report.status,
    summary: summarize(findings),
    findings,
    data: {
      score: report.score,
      categories: report.categories,
      project: report.project,
      source: CAP_BEST_PRACTICES_URL,
    },
    warnings: options.warnings ?? report.warnings,
    durationMs: options.durationMs ?? report.durationMs,
  };
}

/** Converts a destination diagnosis into the envelope. */
export function fromDestinationReport(
  report: DestinationReport,
  options: AdapterOptions = {}
): Report<{ destination: string }> {
  const findings = report.checks.map(destinationFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'destination',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? report.destination,
    status: report.status,
    summary: summarize(findings),
    findings,
    data: { destination: report.destination },
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts an i18n report into the envelope. */
export function fromI18nReport(
  report: I18nReport,
  options: AdapterOptions = {}
): Report<{ root: string; references: number; bundles: I18nReport['bundles'] }> {
  const findings = report.findings.map(i18nFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'i18n',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? report.root,
    status: overallStatus(findings),
    summary: summarize(findings),
    findings,
    data: { root: report.root, references: report.references, bundles: report.bundles },
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts an OData contract diff into the envelope. */
export function fromDiffReport(
  report: DiffReport,
  options: AdapterOptions = {}
): Report<{ baseline: string; current: string; versions: DiffReport['versions'] }> {
  const findings = report.findings.map(diffFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'odata',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? `${report.baseline} → ${report.current}`,
    status: overallStatus(findings),
    summary: summarize(findings),
    findings,
    data: { baseline: report.baseline, current: report.current, versions: report.versions },
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts a CF drift report into the envelope. */
export function fromDriftReport(
  report: DriftReport,
  options: AdapterOptions = {}
): Report<{ left: string; right: string }> {
  const findings = report.findings.map(driftFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'drift',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? `${report.left} → ${report.right}`,
    status: overallStatus(findings),
    summary: summarize(findings),
    findings,
    data: { left: report.left, right: report.right },
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts a memory analysis into the envelope. */
export function fromMemoryAnalysis(
  analysis: MemoryAnalysis,
  options: AdapterOptions = {}
): Report<Omit<MemoryAnalysis, 'findings'>> {
  const findings = analysis.findings.map(memoryFinding);
  const data = {
    status: analysis.status,
    recommendation: analysis.recommendation,
    app: analysis.app,
    verdict: analysis.verdict,
    evidence: analysis.evidence,
    crashes: analysis.crashes,
    observedPeakRssBytes: analysis.observedPeakRssBytes,
    heapLimitMb: analysis.heapLimitMb,
    heapLimitSource: analysis.heapLimitSource,
  };

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'memory',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    target: options.target,
    subject: options.subject,
    status: analysis.status,
    summary: summarize(findings),
    findings,
    data,
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts the local project health scan into the envelope. */
export function fromProjectHealth(
  report: ProjectHealthReport,
  options: AdapterOptions = {}
): Report<ProjectHealthReport> {
  const findings = report.checks.map(projectFinding);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'scan',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? report.generatedAt,
    target: options.target,
    subject: options.subject ?? report.root,
    status: report.status,
    summary: summarize(findings),
    findings,
    data: report,
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Converts the mocked-user listing into the envelope. */
export function fromUsers(
  project: string,
  users: DevUser[],
  options: AdapterOptions = {}
): Report<{ project: string; users: DevUser[] }> {
  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command ?? 'users',
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    target: options.target,
    subject: options.subject ?? project,
    status: 'pass',
    summary: summarize([]),
    findings: [],
    data: { project, users },
    warnings: options.warnings ?? [],
    durationMs: options.durationMs,
  };
}

/** Merges several envelopes into one command result (used by `scan`). */
export function mergeReports(
  command: string,
  reports: Report[],
  options: AdapterOptions & { data?: unknown } = {}
): Report {
  const findings = reports.flatMap((report) => report.findings);

  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command,
    version: options.version ?? packageVersion(),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    target: options.target ?? reports.find((report) => report.target)?.target,
    subject: options.subject,
    status: overallStatus(findings),
    summary: summarize(findings),
    findings,
    data: options.data ?? reports.map((report) => report.data),
    warnings: options.warnings ?? [...new Set(reports.flatMap((report) => report.warnings))],
    durationMs: options.durationMs,
  };
}

/** Counts findings by status. */
export function summarize(findings: ReportFinding[]): ReportSummary {
  const summary: ReportSummary = {
    pass: 0,
    warn: 0,
    fail: 0,
    info: 0,
    skip: 0,
    total: findings.length,
  };

  for (const finding of findings) {
    summary[finding.status] += 1;
  }

  return summary;
}

/** Derives the overall status from findings. */
export function overallStatus(findings: ReportFinding[]): 'pass' | 'warn' | 'fail' {
  if (findings.some((finding) => finding.status === 'fail')) {
    return 'fail';
  }

  return findings.some((finding) => finding.status === 'warn') ? 'warn' : 'pass';
}

function auditFinding(finding: AuditFinding): ReportFinding {
  return {
    id: finding.id,
    title: finding.title,
    status: finding.status,
    cause: finding.cause,
    fix: finding.fix,
    docs: finding.docs ?? `${AUDIT_DOCS}${finding.id}`,
    evidence: {
      ...finding.evidence,
      category: finding.category,
      weight: finding.weight,
    },
    next: finding.next,
    confidence: finding.confidence,
    location: finding.location,
  };
}

function cfFinding(check: CfCheck): ReportFinding {
  return {
    id: check.id,
    title: check.title,
    status: check.status,
    cause: check.cause,
    fix: check.fix,
    docs: check.docs,
    evidence: check.evidence ?? check.details,
    next: check.next,
  };
}

function destinationFinding(check: DestinationCheck): ReportFinding {
  return {
    id: check.id,
    title: check.title,
    status: check.status,
    cause: check.cause,
    fix: check.fix,
    docs: check.docs,
    evidence: check.evidence ?? check.details,
    next: check.next,
  };
}

function i18nFinding(finding: I18nFinding): ReportFinding {
  return {
    id: `i18n.${finding.issue}`,
    title: `i18n ${finding.issue}: ${finding.key}`,
    status: finding.severity === 'error' ? 'fail' : 'warn',
    cause: finding.message,
    docs: `${README_DOCS}i18n-check`,
    evidence: { key: finding.key, lang: finding.lang, issue: finding.issue },
    location: { file: finding.file, line: finding.line },
  };
}

function diffFinding(finding: DiffFinding): ReportFinding {
  return {
    id: `odata.${finding.code}`,
    title: finding.message,
    status: diffStatus(finding.severity),
    cause: finding.message,
    fix:
      finding.severity === 'breaking'
        ? 'Update consumers or restore the old contract before releasing.'
        : undefined,
    docs: `${README_DOCS}odata-contract-diff`,
    evidence: {
      code: finding.code,
      target: finding.target,
      severity: finding.severity,
      before: finding.before,
      after: finding.after,
    },
    next: ['btp-health-check odata <baseline> <current> --format json'],
  };
}

function driftFinding(finding: DriftFinding): ReportFinding {
  const delta =
    finding.kind === 'changed'
      ? `${finding.left ?? '∅'} → ${finding.right ?? '∅'}`
      : finding.kind === 'added'
        ? finding.right
        : finding.left;

  return {
    id: finding.expected ? 'drift.expected' : `drift.${finding.kind}`,
    title: `${finding.path}${delta ? `: ${delta}` : ''}`,
    status: finding.expected ? 'info' : 'warn',
    cause: `${finding.kind}${finding.reason ? ` (${finding.reason})` : ''}`,
    fix: finding.expected
      ? undefined
      : 'Align both environments or declare the difference in the drift rules file.',
    docs: `${README_DOCS}cf-environment-drift`,
    evidence: {
      path: finding.path,
      kind: finding.kind,
      left: finding.left,
      right: finding.right,
      expected: finding.expected,
      reason: finding.reason,
    },
    next: ['btp-health-check drift <left.json> <right.json> --format json'],
  };
}

function memoryFinding(finding: MemoryAnalysis['findings'][number]): ReportFinding {
  return {
    id: `memory.${finding.code}`,
    title: finding.message,
    status:
      finding.severity === 'error' ? 'fail' : finding.severity === 'warning' ? 'warn' : 'info',
    cause: finding.message,
    fix: finding.hint,
    docs: `${README_DOCS}cf-memory-guard`,
    evidence: { code: finding.code },
    next: [
      'btp-health-check memory explain <app>',
      'btp-health-check memory suggest <app> --format json',
    ],
  };
}

function projectFinding(check: HealthCheck): ReportFinding {
  return {
    id: `local.${check.name}`,
    title: check.name,
    status: check.status,
    cause: check.findings > 0 ? `${check.findings} finding(s).` : undefined,
    docs: `${README_DOCS}development`,
    evidence: check.details,
    next: [`btp-health-check scan <root> --format json`],
  };
}

function diffStatus(severity: DiffFinding['severity']): FindingStatus {
  if (severity === 'breaking') {
    return 'fail';
  }

  return severity === 'risky' ? 'warn' : 'info';
}

export { CF_DOCS };
