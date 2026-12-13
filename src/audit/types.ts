/** Base URL for the SAP CAP Node.js best-practices guidance. */
export const CAP_BEST_PRACTICES_URL = 'https://cap.cloud.sap/docs/node.js/best-practices';

/** Builds a deep link into the CAP best-practices page. */
export function capDocs(anchor: string): string {
  return `${CAP_BEST_PRACTICES_URL}#${anchor}`;
}

/** Stable category identifiers used by the audit score and filters. */
export const AUDIT_CATEGORY_IDS = [
  'dependencies',
  'security',
  'availability',
  'error-handling',
  'data-correctness',
  'project-hygiene',
] as const;

/** One audit category. */
export type AuditCategoryId = (typeof AUDIT_CATEGORY_IDS)[number];

/** Category metadata and weight in the overall score. */
export interface AuditCategoryDefinition {
  id: AuditCategoryId;
  title: string;
  description: string;
  weight: number;
  docs: string;
}

/** The six weighted categories. Weights add up to 100. */
export const AUDIT_CATEGORIES: readonly AuditCategoryDefinition[] = Object.freeze([
  {
    id: 'dependencies',
    title: 'Dependencies',
    description: 'CAP and Node.js dependency ranges, lockfile and support status.',
    weight: 20,
    docs: capDocs('dependencies'),
  },
  {
    id: 'security',
    title: 'Security',
    description: 'Helmet, CSP, CSRF, CORS and authentication configuration.',
    weight: 25,
    docs: capDocs('securing-your-application'),
  },
  {
    id: 'availability',
    title: 'Availability',
    description: 'Health and readiness endpoints for platform monitoring.',
    weight: 15,
    docs: capDocs('availability-checks'),
  },
  {
    id: 'error-handling',
    title: 'Error handling',
    description: 'Crash-only behaviour, catch blocks and preservation of error origins.',
    weight: 15,
    docs: capDocs('error-handling'),
  },
  {
    id: 'data-correctness',
    title: 'Data correctness',
    description: 'Timestamps, Decimal/Int64 arithmetic and custom $count handling.',
    weight: 15,
    docs: capDocs('timestamps'),
  },
  {
    id: 'project-hygiene',
    title: 'Project hygiene',
    description: 'Private configuration, tests, CI and deployment descriptors.',
    weight: 10,
    docs: capDocs('deploy'),
  },
]);

/** Finding status in an audit. */
export type AuditFindingStatus = 'pass' | 'warn' | 'fail' | 'info' | 'skip';

/** One audit finding with a fix and evidence. */
export interface AuditFinding {
  id: string;
  title: string;
  status: AuditFindingStatus;
  category: AuditCategoryId;
  weight: number;
  cause?: string;
  fix?: string;
  docs?: string;
  evidence?: Record<string, unknown>;
  next?: string[];
  confidence?: 'high' | 'medium' | 'low';
  location?: { file: string; line?: number; column?: number };
}

/** Counts by finding status. */
export interface AuditCounts {
  pass: number;
  warn: number;
  fail: number;
  info: number;
  skip: number;
  total: number;
}

/** Scored result for one category. */
export interface AuditCategoryResult extends AuditCategoryDefinition {
  score: number | null;
  status: 'pass' | 'warn' | 'fail';
  counts: AuditCounts;
  findings: AuditFinding[];
}

/** Project metadata included in the report. */
export interface AuditProjectSummary {
  name?: string;
  version?: string;
  cdsRange?: string;
  cdsMajor?: number;
  nodeEngine?: string;
  files: number;
  hasLockfile: boolean;
  hasTests: boolean;
  hasCi: boolean;
}

/** The complete audit report. */
export interface AuditReport {
  tool: 'btp-health-check';
  generatedAt: string;
  root: string;
  score: number;
  status: 'pass' | 'warn' | 'fail';
  categories: AuditCategoryResult[];
  findings: AuditFinding[];
  summary: AuditCounts;
  project: AuditProjectSummary;
  warnings: string[];
  durationMs: number;
}

/** Options for a CAP audit. */
export interface AuditOptions {
  categories?: AuditCategoryId[];
  now?: Date;
}
