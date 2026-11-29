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
  readinessHealthCheck?: CfHealthCheck;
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
  cpuPercent?: number;
  cpuEntitlementPercent?: number;
  logRateBytesPerSecond?: number;
  logRateLimitBytesPerSecond?: number;
  details?: string;
  isolationSegment?: string;
  host?: string;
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
  createdAt?: string;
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
  builds?: CfBuildEvidence[];
  tasks?: CfTaskEvidence[];
  sidecars?: CfSidecarEvidence[];
  auditEvents?: CfEventEvidence[];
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
  appStates?: Array<string | undefined>;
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
  securityGroups?: CfSecurityGroupEvidence[];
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

/** One role held by the current CF user. */
export interface CfRoleEntry {
  guid?: string;
  type: string;
  space?: string;
  organization?: string;
}

/** Roles visible for the current user. */
export interface CfRoleSummary {
  user?: string;
  roles: CfRoleEntry[];
}

/** One app row for `cf apps`. */
export interface CfAppSummary {
  guid: string;
  name: string;
  state?: string;
  instances: number;
  memoryInMb: number;
  diskInMb: number;
  processTypes: string[];
  routes: string[];
  crashedInstances?: number;
  downInstances?: number;
  maxMemoryRatio?: number;
  maxDiskRatio?: number;
}

/** Detailed app state for `cf app`. */
export interface CfAppDetail {
  guid: string;
  name: string;
  state?: string;
  processes: CfProcessResource[];
  stats: Record<string, CfProcessStats[]>;
  routes: CfRouteResource[];
  droplet?: CfDropletEvidence;
  sshEnabled?: boolean;
}

/** Redacted environment summary for `cf env`. */
export interface CfEnvSummary {
  app: string;
  available: boolean;
  environment: Record<string, string>;
  vcapServices: string[];
  nodeEnv?: string;
  nodeOptions?: string;
}

/** One audit event for `cf events`. */
export interface CfEventEvidence {
  guid: string;
  type: string;
  createdAt: string;
  actor?: string;
  data?: Record<string, unknown>;
}

/** One parsed `cf logs --recent` line. */
export interface CfLogLine {
  timestamp?: string;
  sourceType: string;
  sourceInstance?: string;
  stream: 'OUT' | 'ERR';
  message: string;
}

/** One service row for `cf services`. */
export interface CfServiceSummary {
  guid: string;
  name: string;
  type?: string;
  planName?: string;
  offeringName?: string;
  lastOperation?: {
    type?: string;
    state?: string;
    description?: string;
  };
  boundApps: number;
  keyCount: number;
}

/** Detailed service instance for `cf service` and `cf service-keys`. */
export interface CfServiceDetail extends CfServiceSummary {
  boundAppNames: string[];
  serviceKeyNames: string[];
  oldestKeyAgeDays?: number;
}

/** One package for `cf packages`. */
export interface CfPackageEvidence {
  guid: string;
  state?: string;
  type?: string;
  createdAt?: string;
}

/** One task for `cf tasks`. */
export interface CfTaskEvidence {
  guid: string;
  name?: string;
  state?: string;
  command?: string;
  createdAt?: string;
  memoryInMb?: number;
  diskInMb?: number;
  failureReason?: string;
}

/** One build for `cf builds`. */
export interface CfBuildEvidence {
  guid: string;
  state?: string;
  createdAt?: string;
  error?: string;
  lifecycle?: string;
  stagingMemoryMb?: number;
  stagingDiskMb?: number;
}

/** One revision for `cf revisions`. */
export interface CfRevisionEvidence {
  guid: string;
  version?: number;
  description?: string;
  createdAt?: string;
  deployed?: boolean;
}

/** One sidecar for `cf sidecars`. */
export interface CfSidecarEvidence {
  name: string;
  command?: string;
  memoryInMb?: number;
  processTypes: string[];
}

/** One security group for `cf security-groups`. */
export interface CfSecurityGroupEvidence {
  guid?: string;
  name: string;
  rulesCount: number;
  running?: boolean;
  staging?: boolean;
  hasPrivateCidr?: boolean;
}

/** Quota and usage summary for `cf quota`. */
export interface CfQuotaSummary {
  space?: CfQuotaEvidence;
  org?: CfQuotaEvidence;
  orgUsage?: { memoryInMb?: number; startedInstances?: number };
  appsMemoryUsedMb?: number;
  largestAppMemoryMb?: number;
}

/** One plan in the marketplace. */
export interface CfMarketplacePlan {
  guid: string;
  name: string;
  visibility?: string;
  free?: boolean;
}

/** One service offering in the marketplace. */
export interface CfMarketplaceOffering {
  guid?: string;
  name: string;
  description?: string;
  plans: CfMarketplacePlan[];
}

/** One stack returned by `cf stacks`. */
export interface CfStackEvidence {
  guid?: string;
  name: string;
  description?: string;
}

/** One buildpack returned by `cf buildpacks`. */
export interface CfBuildpackEvidence {
  guid?: string;
  name: string;
  filename?: string;
  enabled?: boolean;
  locked?: boolean;
}

/** Health-check configuration for one process. */
export interface CfHealthCheckProcess {
  type: string;
  healthCheck?: CfHealthCheck;
  readinessHealthCheck?: CfHealthCheck;
}
