export * from './index';
export { auditCapProject, resolveCategories as resolveAuditCategories } from './audit/scan';
export { renderAuditHtml, renderAuditMarkdown, renderAuditText } from './audit/render';
export type {
  AuditCategoryDefinition,
  AuditCategoryId,
  AuditCategoryResult,
  AuditCounts,
  AuditFinding,
  AuditFindingStatus,
  AuditOptions,
  AuditProjectSummary,
  AuditReport,
} from './audit/types';
export {
  diffMetadataXml,
  diffModels,
  hasFindingsAtOrAbove,
  summarize as summarizeDiff,
} from './odata/diff';
export type {
  DiffFinding,
  DiffOptions,
  DiffReport,
  DiffSeverity,
  DiffSummary,
  FailOn,
} from './odata/diff';
export { expandType, loadMetadata, parseMetadataXml } from './odata/metadata';
export type {
  EntitySetDefinition,
  EntityTypeDefinition,
  NavigationPropertyDefinition,
  ODataModel,
  ODataVersion,
  OperationDefinition,
  ParameterDefinition,
  PropertyDefinition,
} from './odata/metadata';
export { hasChanges, renderDiffReport } from './odata/render';
export type { DiffFormat } from './odata/render';
export { diagnoseDestination } from './destination/diagnose';
export { decodeJwt, inspectJwt } from './destination/jwt';
export type { DecodedJwt, JwtExpectations, JwtInspection } from './destination/jwt';
export { explainError, KNOWLEDGE_BASE } from './destination/knowledge';
export type { KnowledgeEntry } from './destination/knowledge';
export { renderDestinationReport } from './destination/render';
export type { DestinationFormat } from './destination/render';
export {
  credentialValue,
  findConnectivityBinding,
  findDestinationBinding,
  findService,
  findXsuaaBinding,
  loadBindings,
  parseBindingSource,
} from './destination/sources';
export type {
  BindingCollection,
  BindingSourceOptions,
  CheckStatus,
  DestinationAuthToken,
  DestinationCheck,
  DestinationDocument,
  DestinationReport,
  DiagnoseOptions,
  ServiceBinding,
} from './destination/types';
export {
  detectMemoryLimit,
  maxOldSpaceSizeMb,
  parseLimitValue,
  parseMaxOldSpaceSize,
  recommendMemory,
  recommendMemoryFromPeak,
} from './memory/cgroup';
export type { LimitDetectionOptions, MemoryLimit } from './memory/cgroup';
export { classifyCrashEvents, classifyCrashLogs, mergeClassifications } from './memory/crash';
export {
  analyzeMemorySample,
  explainCfCrash,
  formatRecommendation,
  parseCfApp,
  renderMemoryAnalysis,
  sampleMemory,
} from './memory/analyze';
export type { ExplainCfOptions } from './memory/analyze';
export { startMemoryGuard } from './memory/sampler';
export type { MemoryGuardHandle } from './memory/sampler';
export type {
  CfAppInfo,
  CrashClass,
  CrashClassification,
  CrashEventEvidence,
  MemoryAnalysis,
  MemoryEvidence,
  MemoryFinding,
  MemoryRecommendation,
  MemorySample,
  MemoryVerdict,
  MemoryVerdictClass,
  ProcessUsageEvidence,
} from './memory/types';
export { cfCliRunner, collectCfSnapshot, normalizeSnapshot } from './drift/cf';
export {
  CfApiError,
  cfCliRunner as cfClientRunner,
  createCfClient,
  friendlyCfError,
  readCfError,
} from './cf/client';
export type { CfClient, CfClientOptions, CfListResult } from './cf/client';
export {
  allowedPathPatterns,
  assertAllowedCliArgs,
  assertValidResourceName,
  isAllowedPath,
  normalizeAllowedPath,
} from './cf/allowlist';
export { createFixtureRunner, createRecordingRunner, loadFixtureIndex } from './cf/fixtures';
export type { FixtureIndex, FixtureRequest } from './cf/fixtures';
export { decodeTokenExpiry, parseCfVersion, readCfConfig, runPreflight } from './cf/preflight';
export type { CfConfig, CfPreflightOptions, CfPreflightResult } from './cf/preflight';
export {
  collectAppEvidence,
  collectSpaceEvidence,
  resolveApp,
  resolveSpaceGuidByName,
} from './cf/evidence';
export { assessApp, assessSpace } from './cf/assess';
export { checkIds, failsCfAssessment, renderCfAssessment } from './cf/render';
export type { CfRenderFormat } from './cf/render';
export { openFixtureBundle, recordAppBundle } from './cf/record';
export { loadAppBindings, loadAppDestinations } from './cf/destination';
export { classifyLogs, classificationToFinding, LOG_RULES } from './logs/classify';
export type { LogClassification, LogRule } from './logs/classify';
export { parseLogLine, parseLogLines, sourceFamily } from './logs/parse';
export { analyzeRtr, parseRtr, parseRtrLines } from './logs/rtr';
export type { RtrEntry } from './logs/rtr';
export { createTimeline } from './cf/timeline';
export type { TimelineEntry, TimelineInput, TimelineResult } from './cf/timeline';
export { rankRootCauses } from './cf/doctor';
export type { RootCauseCandidate } from './cf/doctor';
export { createCfInspector } from './cf/inspect';
export type { CfInspector, CfInspectorOptions } from './cf/inspect';

export type { AppDestinationOptions } from './cf/destination';
export { detectNodeMajor, NODE_EOL_CHECKED_AT, NODE_EOL_SOURCE, nodeEolInfo } from './cf/node-eol';
export type { NodeEolInfo, NodeEolRelease } from './cf/node-eol';
export { readCdsRequires, readMtaResources, readProjectRequirements } from './cf/project';
export type {
  CfAppEvidence,
  CfAppResource,
  CfAssessOptions,
  CfAssessmentReport,
  CfAssessmentSummary,
  CfBindingResource,
  CfCheck,
  CfCheckStatus,
  CfCrashEvent,
  CfDeploymentEvidence,
  CfDestinationSummary,
  CfDropletEvidence,
  CfEnvEvidence,
  CfEnvironment,
  CfEvidenceOptions,
  CfHealthCheck,
  CfProcessResource,
  CfProcessStats,
  CfProjectRequirements,
  CfQuotaEvidence,
  CfRouteResource,
  CfRunner as CfAssessmentRunner,
  CfServiceInstanceResource,
  CfSeverity,
  CfSpaceEvidence,
  CfSpaceRoute,
  CfTargetInfo,
} from './cf/types';
export type { CfRunner, CollectOptions } from './drift/cf';
export { compareSnapshots, hasUnexpectedDrift } from './drift/compare';
export { renderDriftReport } from './drift/render';
export type { DriftFormat } from './drift/render';
export type {
  CfBinding,
  CfDestination,
  CfHealthCheckSnapshot,
  CfProcess,
  CfSnapshot,
  DriftFinding,
  DriftReport,
  DriftRule,
  DriftRules,
} from './drift/types';
export { checkI18n, failsOn, parseIssueList } from './i18n/check';
export type { I18nBundle, I18nFinding, I18nIssue, I18nOptions, I18nReport } from './i18n/check';
export { parseCsv, parseProperties } from './i18n/properties';
export type { ParsedCsv, ParsedProperties, PropertyEntry } from './i18n/properties';
export { renderI18nReport } from './i18n/render';
export type { I18nFormat } from './i18n/render';
export {
  fromAuditReport,
  fromCfAssessment,
  fromDestinationReport,
  fromDiffReport,
  fromDriftReport,
  fromI18nReport,
  fromMemoryAnalysis,
  fromProjectHealth,
  fromUsers,
  mergeReports,
  overallStatus,
  summarize as summarizeReport,
} from './report/adapters';
export type { AdapterOptions } from './report/adapters';
export {
  LLM_MAX_CHARS,
  renderLlm,
  renderReport,
  renderReportJson,
  renderReportMarkdown,
  renderReportText,
  renderSarif,
} from './report/render';
export type { ReportFormat } from './report/render';
export type { FindingStatus, Report, ReportFinding, ReportSummary } from './report/types';
export { packageVersion } from './report/version';
export { runLocalChecks } from './local/xs';
export type { LocalCheck, LocalFinding } from './local/xs';
export { createReadinessHandler, installReadinessEndpoint } from './health/readiness';
