export interface CfHealthCheckSnapshot {
  type?: string;
  endpoint?: string;
  timeout?: number;
  invocationTimeout?: number;
}

export interface CfProcess {
  type: string;
  instances: number;
  memoryMb: number;
  diskMb: number;
  command?: string;
  healthCheck?: CfHealthCheckSnapshot;
}

export interface CfBinding {
  name: string;
  type?: string;
  service?: string;
  plan?: string;
  tags?: string[];
}

export interface CfDestination {
  name: string;
  properties: Record<string, string>;
}

export interface CfSnapshot {
  schemaVersion: 1;
  app: string;
  space?: string;
  org?: string;
  collectedAt?: string;
  env: Record<string, string>;
  bindings: CfBinding[];
  routes: string[];
  processes: CfProcess[];
  buildpacks?: string[];
  stack?: string;
  appState?: string;
  sshEnabled?: boolean;
  nodeEnv?: string;
  nodeOptions?: string;
  healthChecks?: Record<string, CfHealthCheckSnapshot>;
  envGroups?: {
    running?: string[];
    staging?: string[];
  };
  nodeVersion?: {
    major?: number;
    source?: string;
    raw?: string;
  };
  destinations?: CfDestination[];
  metadata?: Record<string, unknown>;
}

export interface DriftFinding {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  severity: 'warning' | 'info';
  left?: string;
  right?: string;
  expected: boolean;
  reason?: string;
}

export interface DriftReport {
  tool: 'cf-env-drift';
  generatedAt: string;
  left: string;
  right: string;
  summary: {
    added: number;
    removed: number;
    changed: number;
    expected: number;
    unexpected: number;
    total: number;
  };
  findings: DriftFinding[];
}

export interface DriftRule {
  path: string;
  reason?: string;
}

export interface DriftRules {
  expected?: DriftRule[];
  ignore?: DriftRule[];
}
