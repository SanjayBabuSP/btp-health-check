export interface MemorySample {
  timestamp: string;
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  arrayBuffersBytes: number;
  limitBytes?: number;
  usageRatio?: number;
  maxOldSpaceSizeMb?: number;
  source?: string;
}

export interface MemoryRecommendation {
  currentLimitBytes?: number;
  recommendedMaxOldSpaceMb: number;
  recommendedContainerMemoryMb: number;
  command: string;
}

export interface MemoryFinding {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  hint?: string;
}

export interface CfAppInfo {
  memoryMb?: number;
  diskMb?: number;
  instances?: string;
  buildpacks?: string[];
  stack?: string;
}

/** Crash classes that require different fixes. */
export type CrashClass =
  'container-oom' | 'v8-heap-oom' | 'app-error' | 'health-check-failure' | 'unknown';

/** One crash event copied from structured CF data. */
export interface CrashEventEvidence {
  guid?: string;
  type?: string;
  createdAt?: string;
  exitStatus?: number;
  exitDescription?: string;
  reason?: string;
  instanceIndex?: number;
}

/** Aggregated crash evidence for one class. */
export interface CrashClassification {
  class: CrashClass;
  count: number;
  lastAt?: string;
  evidence: string[];
}

/** The most likely explanation chosen after analysing the evidence. */
export type MemoryVerdictClass = CrashClass | 'restart-loop' | 'no-evidence';

export interface MemoryVerdict {
  class: MemoryVerdictClass;
  summary: string;
  confidence: 'high' | 'medium' | 'low';
}

/** Live process usage used as observed RSS evidence. */
export interface ProcessUsageEvidence {
  state?: string;
  memBytes?: number;
  memQuotaBytes?: number;
  uptimeSeconds?: number;
}

/** Structured evidence for `memory explain` and `memory suggest`. */
export interface MemoryEvidence {
  appName?: string;
  limitBytes?: number;
  heapLimitMb?: number;
  heapLimitSource?: string;
  processCommand?: string;
  nodeOptions?: string;
  events?: CrashEventEvidence[];
  logs?: string;
  usage?: ProcessUsageEvidence[];
}

export interface MemoryAnalysis {
  status: 'pass' | 'warn' | 'fail';
  findings: MemoryFinding[];
  recommendation: MemoryRecommendation;
  app?: CfAppInfo;
  verdict?: MemoryVerdict;
  evidence?: string[];
  crashes?: CrashClassification[];
  observedPeakRssBytes?: number;
  heapLimitMb?: number;
  heapLimitSource?: string;
}
