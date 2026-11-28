import type cds from '@sap/cds';
import type { MemorySample } from './memory/types';

export type CdsRuntime = typeof cds;
export type CdsService = cds.Service;
export type CdsRequest = cds.Request;
export type CdsLogger = ReturnType<typeof cds.log>;

/** Severity used by static checks that are not part of the OData diff. */
export type FindingSeverity = 'error' | 'warning' | 'info';

/** A single actionable problem found in a project or runtime snapshot. */
export interface Finding {
  severity: FindingSeverity;
  code: string;
  message: string;
  file?: string;
  line?: number;
  hint?: string;
}

/** Common report shape shared by the CLI and the CAP health endpoint. */
export interface DiagnosticReport {
  tool: string;
  generatedAt: string;
  status: 'pass' | 'warn' | 'fail';
  findings: Finding[];
  details?: Record<string, unknown>;
}

/** Minimal logger contract used by modules that must run outside CAP. */
export interface Logger {
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

/** Options for the runtime memory sampler. */
export interface MemoryGuardOptions {
  intervalMs?: number;
  warnAt?: number[];
  heapSnapshot?: boolean;
  heapSnapshotPath?: string;
  limitBytes?: number;
  logger?: Logger;
  onSample?: (sample: MemorySample) => void;
}
