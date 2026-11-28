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

export interface MemoryAnalysis {
  status: 'pass' | 'warn' | 'fail';
  findings: MemoryFinding[];
  recommendation: MemoryRecommendation;
  app?: CfAppInfo;
}
