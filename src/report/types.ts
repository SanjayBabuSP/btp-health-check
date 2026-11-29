/** One finding status in the versioned report envelope. */
export type FindingStatus = 'pass' | 'warn' | 'fail' | 'info' | 'skip';

/** A normalized finding shared by every command. */
export interface ReportFinding {
  id: string;
  title: string;
  status: FindingStatus;
  cause?: string;
  fix?: string;
  docs?: string;
  evidence?: Record<string, unknown>;
  next?: string[];
  confidence?: 'high' | 'medium' | 'low';
  location?: { file: string; line?: number; column?: number };
  requires?: string;
}

/** Counts by finding status. */
export type ReportSummary = Record<FindingStatus, number> & { total: number };

/** The stable, versioned output envelope for every command. */
export interface Report<TData = unknown> {
  schemaVersion: 1;
  tool: 'btp-health-check';
  command: string;
  version: string;
  generatedAt: string;
  target?: { apiUrl?: string; org?: string; space?: string; user?: string };
  subject?: string;
  status: 'pass' | 'warn' | 'fail';
  summary: ReportSummary;
  findings: ReportFinding[];
  data?: TData;
  warnings: string[];
  durationMs?: number;
}
