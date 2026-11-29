import type { PLUGIN_NAME } from '../meta';

/** Runs one `cf` command and returns stdout. */
export type CfRunner = (args: string[]) => string;

/** Severity of a Cloud Foundry assessment check. */
export type CfSeverity = 'fail' | 'warn' | 'info';

/** Status of a Cloud Foundry assessment check. */
export type CfCheckStatus = 'pass' | 'warn' | 'fail' | 'info' | 'skip';

/** One actionable result of a Cloud Foundry assessment. */
export interface CfCheck {
  id: string;
  title: string;
  status: CfCheckStatus;
  severity?: CfSeverity;
  cause?: string;
  fix?: string;
  docs?: string;
  evidence?: Record<string, unknown>;
  next?: string[];
  details?: Record<string, unknown>;
}

/** Target context shown at the top of every CF report. */
export interface CfTargetInfo {
  apiUrl?: string;
  org?: string;
  space?: string;
  organizationGuid?: string;
  spaceGuid?: string;
  tokenExpiresAt?: string;
  tokenExpiresInSeconds?: number;
  warnings: string[];
}

/** Counts by check status. */
export interface CfAssessmentSummary {
  pass: number;
  warn: number;
  fail: number;
  info: number;
  skip: number;
  total: number;
}

/** Report produced by `app` and `space`. */
export interface CfAssessmentReport {
  tool: typeof PLUGIN_NAME;
  command: 'app' | 'space';
  generatedAt: string;
  target: CfTargetInfo;
  app?: string;
  status: 'pass' | 'warn' | 'fail';
  checks: CfCheck[];
  summary: CfAssessmentSummary;
  details?: Record<string, unknown>;
}

/** Minimal app resource used by the assessment layer. */
export interface CfAppResource {
  guid: string;
  name: string;
  state?: string;
  spaceGuid?: string;
  createdAt?: string;
}

/** Health-check configuration exposed by a v3 process. */
export interface CfHealthCheck {
  type?: string;
  endpoint?: string;
  timeout?: number;
  invocationTimeout?: number;
  interval?: number;
}

/** A v3 process resource. */
export interface CfProcessResource {
  guid: string;
  appGuid?: string;
  type: string;
  instances: number;
  memoryInMb: number;
  diskInMb: number;
  command?: string;
  healthCheck?: CfHealthCheck;
}

/** One instance's process stats. */
export interface CfProcessStats {
  processType?: string;
  index: number;
  state?: string;
  memBytes?: number;
  memQuotaBytes?: number;
  diskBytes?: number;
  diskQuotaBytes?: number;
  uptimeSeconds?: number;
}

/** A v3 route resource. */
export interface CfRouteResource {
  guid: string;
  url: string;
  path?: string;
}

/** A service instance with plan and operation evidence. */
export interface CfServiceInstanceResource {
  guid: string;
  name: string;
  type?: string;
  tags: string[];
  planName?: string;
  offeringName?: string;
  lastOperation?: {
    type?: string;
    state?: string;
    description?: string;
  };
}

/** A service credential binding attached to an app or instance. */
export interface CfBindingResource {
  guid: string;
  name: string;
  type?: string;
  serviceInstanceGuid?: string;
  serviceInstanceName?: string;
  planName?: string;
  offeringName?: string;
  tags: string[];
}

/** Environment evidence with secret values retained only in memory. */
export interface CfEnvEvidence {
  available: boolean;
  unavailableReason?: string;
  variables: Record<string, string>;
  stagingNames: string[];
  runningNames: string[];
  stagingSelected: Record<string, string>;
  runningSelected: Record<string, string>;
  systemNames: string[];
}

/** Current droplet evidence. */
export interface CfDropletEvidence {
  guid?: string;
  stack?: string;
  buildpacks: Array<{
    name?: string;
    version?: string;
    detectOutput?: string;
  }>;
}

/** Classified crash fields copied from an audit event. */
export interface CfCrashEvent {
  guid: string;
  type: string;
  createdAt: string;
  exitStatus?: number;
  exitDescription?: string;
  reason?: string;
  instanceIndex?: number;
}

/** Latest deployment status. */
export interface CfDeploymentEvidence {
  guid: string;
  statusValue?: string;
  statusReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** A destination name and the properties relevant to connectivity checks. */
export interface CfDestinationSummary {
  name: string;
  proxyType?: string;
  authentication?: string;
}

/** Environment variable group names. */
export interface CfEnvironmentVariableGroup {
  names: string[];
}

/** Everything the `app` assessment needs, collected from the v3 API. */
export interface CfAppEvidence {
  target: CfTargetInfo;
  app: CfAppResource;
  env: CfEnvEvidence;
  processes: CfProcessResource[];
  processDetails: Record<string, CfProcessResource>;
  stats: Record<string, CfProcessStats[]>;
  routes: CfRouteResource[];
  bindings: CfBindingResource[];
  bindingsAvailable?: boolean;
  serviceInstances: CfServiceInstanceResource[];
  sshEnabled?: boolean;
  sshReason?: string;
  droplet?: CfDropletEvidence;
  crashEvents: CfCrashEvent[];
  deployment?: CfDeploymentEvidence;
  destinations?: CfDestinationSummary[];
  envGroups: {
    running?: CfEnvironmentVariableGroup;
    staging?: CfEnvironmentVariableGroup;
  };
}

/** A quota relevant to space or organization capacity. */
export interface CfQuotaEvidence {
  guid?: string;
  name?: string;
  totalMemoryMb?: number;
  totalInstances?: number;
  totalServiceInstances?: number;
  totalServiceKeys?: number;
  totalRoutes?: number;
}

/** A route with its destination count. */
export interface CfSpaceRoute extends CfRouteResource {
  destinationCount?: number;
  destinations?: Array<{ appGuid?: string; appName?: string }>;
}

/** Everything the `space` assessment needs, collected from the v3 API. */
export interface CfSpaceEvidence {
  target: CfTargetInfo;
  space: {
    guid: string;
    name: string;
    organizationGuid?: string;
  };
  apps: CfAppResource[];
  processes: CfProcessResource[];
  serviceInstances: CfServiceInstanceResource[];
  bindings: CfBindingResource[];
  bindingsAvailable?: boolean;
  routes: CfSpaceRoute[];
  droplets: Record<string, CfDropletEvidence>;
  spaceQuota?: CfQuotaEvidence;
  orgQuota?: CfQuotaEvidence;
  orgUsage?: { memoryInMb?: number; startedInstances?: number };
  appDetails?: Record<string, CfAppEvidence>;
}

/** Deployment environment used to tighten thresholds. */
export type CfEnvironment = 'dev' | 'qa' | 'prod';

/** Requirements discovered in `mta.yaml` and `package.json`. */
export interface CfProjectRequirements {
  mtaResources: string[];
  cdsRequires: string[];
}

/** Options for the pure assessment functions. */
export interface CfAssessOptions {
  env?: CfEnvironment;
  project?: CfProjectRequirements;
  probe?: boolean;
  fetchImpl?: typeof fetch;
  now?: Date;
  timeoutMs?: number;
  maxRouteProbes?: number;
}

/** Options for evidence collection. */
export interface CfEvidenceOptions {
  spaceName?: string;
  deep?: boolean;
  now?: Date;
}
