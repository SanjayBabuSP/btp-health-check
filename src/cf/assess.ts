import { isSecretName } from '../utils';
import { classifyCrashEvents } from '../memory/crash';
import { parseMaxOldSpaceSize } from '../memory/cgroup';
import type { CrashClassification } from '../memory/types';
import { detectNodeMajor, nodeEolInfo } from './node-eol';
import { redactText } from './redact';
import { PLUGIN_NAME } from '../meta';
import type {
  CfAppEvidence,
  CfAssessOptions,
  CfAssessmentReport,
  CfAssessmentSummary,
  CfCheck,
  CfEnvironment,
  CfProcessResource,
  CfProcessStats,
  CfSpaceEvidence,
  CfTargetInfo,
} from './types';

const DOCS_BASE = `https://github.com/SanjayBabuSP/${PLUGIN_NAME}/blob/main/docs/05-reference/CF_ASSESSMENT.md#`;
const APP_NEXT: Record<string, string[]> = {
  'app.state': ['cf start <app>'],
  'app.instances-ha': ['cf scale <app> -i 2'],
  'app.instance-health': [
    'btp-health-check cf logs <app> --errors',
    'btp-health-check cf events <app>',
  ],
  'app.memory-usage': ['btp-health-check memory explain <app>'],
  'app.disk-usage': ['btp-health-check cf app <app> --format json'],
  'app.crashes': [
    'btp-health-check memory explain <app>',
    'btp-health-check cf logs <app> --errors',
  ],
  'app.heap-vs-quota': [
    'btp-health-check memory suggest <app> --format json',
    'btp-health-check memory explain <app>',
  ],
  'app.health-check': ['btp-health-check cf health-check <app>'],
  'app.node-env': ['cf set-env <app> NODE_ENV production', 'cf restage <app>'],
  'app.node-version': ['btp-health-check cf builds <app>'],
  'app.stack': ['btp-health-check cf stacks', 'cf restage <app>'],
  'app.ssh': ['cf disable-ssh <app>'],
  'app.bindings': [
    'btp-health-check cf services',
    'btp-health-check destination <name> --app <app>',
  ],
  'app.service-ops': ['btp-health-check cf services'],
  'app.routes': ['btp-health-check cf routes', 'btp-health-check cf app <app>'],
  'app.plaintext-secrets': ['btp-health-check cf env <app>'],
  'app.deployment': [
    'btp-health-check cf builds <app>',
    'btp-health-check cf events <app>',
    'btp-health-check cf timeline <app>',
  ],
  'app.project-bindings': ['btp-health-check scan <root> --format json'],
  'app.staging': ['btp-health-check cf builds <app>'],
  'app.tasks': ['btp-health-check cf tasks <app>'],
  'app.cpu': ['btp-health-check cf app <app> --format json'],
  'app.log-rate': ['btp-health-check cf app <app> --format json'],
  'app.sidecars': ['btp-health-check cf sidecars <app>'],
  'app.readiness': ['btp-health-check cf health-check <app>'],
  'app.recent-change': ['btp-health-check cf timeline <app>', 'btp-health-check cf events <app>'],
};
const SPACE_NEXT: Record<string, string[]> = {
  'space.apps': ['btp-health-check cf apps'],
  'space.instances': ['btp-health-check cf apps'],
  'space.stacks': ['btp-health-check cf stacks'],
  'space.node-eol': ['btp-health-check cf apps'],
  'space.orphaned-services': ['btp-health-check cf services'],
  'space.service-ops': ['btp-health-check cf services'],
  'space.unmapped-routes': ['btp-health-check cf routes'],
  'space.service-keys': ['btp-health-check cf service-keys <instance>'],
  'space.quota': ['btp-health-check cf quota'],
  'space.security-groups': ['btp-health-check cf security-groups'],
  'space.blue-green-headroom': ['btp-health-check cf quota'],
  'space.deep': ['btp-health-check space --deep --format json'],
};
const NON_SERVICE_REQUIRES = new Set([
  'auth',
  'db',
  'i18n',
  'log',
  'mta',
  'odata',
  'query',
  'server',
  'telemetry',
  'toggles',
]);

/** Runs every app-level check over collected evidence. */
export async function assessApp(
  evidence: CfAppEvidence,
  options: CfAssessOptions = {}
): Promise<CfAssessmentReport> {
  const checks: CfCheck[] = [];
  const web = evidence.processes.find((process) => process.type === 'web') ?? evidence.processes[0];
  const webDetail = web ? (evidence.processDetails[web.type] ?? web) : undefined;
  const allStats = Object.values(evidence.stats).flat();
  const crashes = classifyCrashEvents(evidence.crashEvents);
  const now = options.now ?? new Date();
  const prod = options.env === 'prod';

  checks.push(checkAppState(evidence, prod));
  checks.push(checkInstances(web));
  checks.push(checkInstanceHealth(allStats, crashes));
  checks.push(checkUsage('app.memory-usage', 'Memory usage', allStats, 'mem', options.env));
  checks.push(checkUsage('app.disk-usage', 'Disk usage', allStats, 'disk', options.env));
  checks.push(checkCrashes(crashes, now));
  checks.push(checkHeap(webDetail, evidence, prod));
  checks.push(checkHealthCheck(webDetail));
  checks.push(checkNodeEnv(evidence));
  checks.push(checkNodeVersion(evidence, now));
  checks.push(checkStack(evidence));
  checks.push(checkSsh(evidence, prod));
  checks.push(checkBindings(evidence));
  checks.push(checkServiceOperations(evidence));
  checks.push(await checkRoutes(evidence, options));
  checks.push(checkPlaintextSecrets(evidence));
  checks.push(checkDeployment(evidence));
  checks.push(checkProject(evidence, options));
  checks.push(checkStaging(evidence));
  checks.push(checkTasks(evidence));
  checks.push(checkCpu(allStats));
  checks.push(checkLogRate(allStats));
  checks.push(checkSidecars(evidence, web));
  checks.push(checkReadiness(webDetail, prod));
  checks.push(checkRecentChange(evidence, now));

  return buildReport('app', evidence.target, checks, evidence.app.name, {
    app: evidence.app,
    processes: evidence.processes.map((process) => ({
      ...process,
      command: process.command === undefined ? undefined : redactText(process.command),
    })),
    routes: evidence.routes.map((route) => route.url),
    bindings: evidence.bindings.map((binding) => binding.name),
  });
}

/** Runs every space-level check over collected evidence. */
export async function assessSpace(
  evidence: CfSpaceEvidence,
  options: CfAssessOptions = {}
): Promise<CfAssessmentReport> {
  const checks: CfCheck[] = [];
  const prod = options.env === 'prod';
  const appState = new Map(evidence.apps.map((app) => [app.guid, app.state]));
  const processByApp = new Map<string, CfProcessResource[]>();

  for (const process of evidence.processes) {
    const key = process.appGuid ?? 'unknown';
    processByApp.set(key, [...(processByApp.get(key) ?? []), process]);
  }

  checks.push(checkSpaceApps(evidence, appState, prod));
  checks.push(checkSpaceInstances(evidence));
  checks.push(checkSpaceStacks(evidence));
  checks.push(checkSpaceNodeEol(evidence, options.now ?? new Date()));
  checks.push(checkOrphanedServices(evidence));
  checks.push(checkSpaceServiceOperations(evidence));
  checks.push(checkUnmappedRoutes(evidence));
  checks.push(checkServiceKeyHygiene(evidence));
  checks.push(checkSpaceQuota(evidence, appState));
  checks.push(checkSpaceSecurityGroups(evidence));
  checks.push(checkBlueGreen(evidence, appState));
  checks.push(await checkDeepAppChecks(evidence, options));

  return buildReport('space', evidence.target, checks, evidence.space.name, {
    space: evidence.space,
    appCount: evidence.apps.length,
    serviceInstanceCount: evidence.serviceInstances.length,
    routeCount: evidence.routes.length,
    apps: evidence.apps.map((app) => ({
      name: app.name,
      guid: app.guid,
      state: app.state,
      instances: processByApp
        .get(app.guid)
        ?.reduce((total, process) => total + process.instances, 0),
    })),
    serviceInstances: evidence.serviceInstances.map((instance) => ({
      name: instance.name,
      plan: instance.planName,
      state: instance.lastOperation?.state,
    })),
  });
}

function checkAppState(evidence: CfAppEvidence, prod: boolean): CfCheck {
  const state = evidence.app.state ?? 'UNKNOWN';

  if (state === 'STARTED') {
    return pass('app.state', 'App state', `The app is ${state}.`);
  }

  if (state === 'STOPPED') {
    return prod
      ? fail(
          'app.state',
          'App state',
          'The app is STOPPED and serves no traffic.',
          'Start the app with `cf start <app>` after checking the last deployment.'
        )
      : warn(
          'app.state',
          'App state',
          'The app is STOPPED and serves no traffic.',
          'Start the app with `cf start <app>` after checking the last deployment.'
        );
  }

  return info('app.state', 'App state', `The app state is ${state}.`);
}

function checkInstances(web: CfProcessResource | undefined): CfCheck {
  if (!web) {
    return info('app.instances-ha', 'Web instances', 'No web process was found.');
  }

  if (web.instances === 1) {
    return warn(
      'app.instances-ha',
      'Web instances',
      'The web process runs a single instance, so every restart or platform update causes downtime.',
      'Scale to at least two instances for production or use a rolling deployment.'
    );
  }

  if (web.instances < 1) {
    return fail(
      'app.instances-ha',
      'Web instances',
      'The web process has no instances.',
      'Scale the web process to at least one instance.'
    );
  }

  return pass(
    'app.instances-ha',
    'Web instances',
    `The web process has ${web.instances} instances.`
  );
}

function checkInstanceHealth(stats: CfProcessStats[], crashes: CrashClassification[]): CfCheck {
  if (stats.length === 0) {
    return info(
      'app.instance-health',
      'Instance health',
      'No process stats are available. The app may be stopped or still starting.'
    );
  }

  const unhealthy = stats.filter((entry) => entry.state === 'CRASHED' || entry.state === 'DOWN');

  if (unhealthy.length > 0) {
    return fail(
      'app.instance-health',
      'Instance health',
      `${unhealthy.length} instance(s) are CRASHED or DOWN.`,
      'Read the application logs and crash evidence before scaling memory.',
      { states: stats.map((entry) => entry.state) }
    );
  }

  const shortUptimes = stats.every(
    (entry) => entry.uptimeSeconds !== undefined && entry.uptimeSeconds < 600
  );

  if (shortUptimes && crashes.length > 0) {
    return fail(
      'app.instance-health',
      'Instance health',
      'All instances have a short uptime and recent crash evidence is present.',
      'This is a restart loop. Fix the crash or health check before increasing memory.',
      { uptimes: stats.map((entry) => entry.uptimeSeconds) }
    );
  }

  const starting = stats.filter((entry) => entry.state === 'STARTING');

  if (starting.length > 0) {
    return info(
      'app.instance-health',
      'Instance health',
      `${starting.length} instance(s) are still STARTING.`
    );
  }

  return pass('app.instance-health', 'Instance health', 'All instances are running.');
}

function checkUsage(
  id: string,
  title: string,
  stats: CfProcessStats[],
  kind: 'mem' | 'disk',
  environment: CfEnvironment | undefined
): CfCheck {
  const samples = stats
    .map((entry) => ({
      used: kind === 'mem' ? entry.memBytes : entry.diskBytes,
      quota: kind === 'mem' ? entry.memQuotaBytes : entry.diskQuotaBytes,
    }))
    .filter(
      (entry): entry is { used: number; quota: number } =>
        typeof entry.used === 'number' && typeof entry.quota === 'number' && entry.quota > 0
    );

  if (samples.length === 0) {
    return info(id, title, `No process ${kind === 'mem' ? 'memory' : 'disk'} stats are available.`);
  }

  const peak = samples.reduce(
    (max, entry) => (entry.used / entry.quota > max.used / max.quota ? entry : max),
    samples[0]!
  );
  const ratio = peak.used / peak.quota;
  const thresholds = environment === 'prod' ? { warn: 0.7, fail: 0.85 } : { warn: 0.8, fail: 0.9 };
  const details = {
    peakUsedBytes: peak.used,
    quotaBytes: peak.quota,
    ratio: Number(ratio.toFixed(3)),
  };

  if (ratio >= thresholds.fail) {
    return fail(
      id,
      title,
      `${kind === 'mem' ? 'Memory' : 'Disk'} peak is ${(ratio * 100).toFixed(1)}% of the quota.`,
      kind === 'mem'
        ? 'Reduce retained data, set a lower V8 heap limit, or raise the container memory quota.'
        : 'Clean temporary files or raise the disk quota.',
      details
    );
  }

  if (ratio >= thresholds.warn) {
    return warn(
      id,
      title,
      `${kind === 'mem' ? 'Memory' : 'Disk'} peak is ${(ratio * 100).toFixed(1)}% of the quota.`,
      kind === 'mem'
        ? 'Watch the trend and set --max-old-space-size below the container quota.'
        : 'Watch the trend and clean temporary files.',
      details
    );
  }

  if (ratio < 0.25) {
    return info(
      id,
      title,
      `${kind === 'mem' ? 'Memory' : 'Disk'} peak is only ${(ratio * 100).toFixed(1)}% of the quota; the app may be over-provisioned (cost).`,
      'Consider lowering the quota after confirming the peak across a full week.',
      details
    );
  }

  return pass(
    id,
    title,
    `${kind === 'mem' ? 'Memory' : 'Disk'} peak is ${(ratio * 100).toFixed(1)}% of the quota.`,
    undefined,
    details
  );
}

function checkCrashes(crashes: CrashClassification[], now: Date): CfCheck {
  const last24h = crashes.filter((entry) => within(entry.lastAt, now, 24));
  const last7d = crashes.filter((entry) => within(entry.lastAt, now, 24 * 7));
  const oom24h = last24h.filter(
    (entry) => entry.class === 'container-oom' || entry.class === 'v8-heap-oom'
  );
  const oom7d = last7d.filter(
    (entry) => entry.class === 'container-oom' || entry.class === 'v8-heap-oom'
  );
  const details = {
    last24h: last24h.map((entry) => ({ class: entry.class, count: entry.count })),
    last7d: last7d.map((entry) => ({ class: entry.class, count: entry.count })),
    count24h: last24h.reduce((total, entry) => total + entry.count, 0),
    lastAt: last7d
      .map((entry) => entry.lastAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1),
    exitStatuses: last7d.flatMap((entry) => entry.evidence).slice(0, 10),
  };

  if (oom24h.length > 0) {
    return fail(
      'app.crashes',
      'Crash evidence',
      'An out-of-memory crash was recorded in the last 24 hours.',
      'Run `btp-health-check memory explain <app>` to separate container OOM from V8 heap OOM.',
      details
    );
  }

  if (oom7d.length > 0) {
    return warn(
      'app.crashes',
      'Crash evidence',
      'An out-of-memory crash was recorded in the last 7 days.',
      'Check the memory trend and the heap limit.',
      details
    );
  }

  if (last7d.length > 0) {
    return warn(
      'app.crashes',
      'Crash evidence',
      'Non-memory crashes were recorded in the last 7 days.',
      'Read the application logs for the uncaught exception or health-check failure.',
      details
    );
  }

  return pass(
    'app.crashes',
    'Crash evidence',
    'No crash events were recorded.',
    undefined,
    details
  );
}

function checkHeap(
  web: CfProcessResource | undefined,
  evidence: CfAppEvidence,
  prod: boolean
): CfCheck {
  if (!web) {
    return info('app.heap-vs-quota', 'V8 heap vs container', 'No web process was found.');
  }

  const fromCommand = parseMaxOldSpaceSize(web.command);
  const nodeOptions =
    evidence.env.variables.NODE_OPTIONS ??
    evidence.env.runningSelected.NODE_OPTIONS ??
    evidence.env.stagingSelected.NODE_OPTIONS;
  const fromNodeOptions = parseMaxOldSpaceSize(nodeOptions);
  const heap = fromCommand ?? fromNodeOptions;
  const source = fromCommand !== undefined ? 'process.command' : 'NODE_OPTIONS';
  const quota = web.memoryInMb;
  const details = {
    maxOldSpaceMb: heap,
    heapLimitMb: heap,
    heapLimitSource: heap === undefined ? undefined : source,
    quotaMb: quota,
    containerMemoryMb: quota,
    ratio: heap !== undefined && quota > 0 ? Number((heap / quota).toFixed(3)) : undefined,
    recommendedHeapMb: quota > 0 ? Math.max(64, Math.floor(quota * 0.75)) : undefined,
  };

  if (heap !== undefined && quota > 0 && heap >= quota) {
    return fail(
      'app.heap-vs-quota',
      'V8 heap vs container',
      `--max-old-space-size=${heap} is at or above the ${quota} MB container quota.`,
      `Set --max-old-space-size to about ${Math.floor(quota * 0.75)} MB so V8 collects garbage before the container is killed.`,
      details
    );
  }

  if (heap !== undefined && quota > 0 && heap > quota * 0.9) {
    return warn(
      'app.heap-vs-quota',
      'V8 heap vs container',
      `--max-old-space-size=${heap} leaves less than 10% of the ${quota} MB quota for native memory.`,
      `Lower it to about ${Math.floor(quota * 0.75)} MB. Buffers and native memory do not count against the V8 heap.`,
      details
    );
  }

  if (heap === undefined && !evidence.env.available) {
    return info(
      'app.heap-vs-quota',
      'V8 heap vs container',
      `The heap limit could not be determined: ${evidence.env.unavailableReason ?? 'the app environment is not readable'}.`,
      'Use a SpaceDeveloper or set NODE_OPTIONS explicitly to make the limit visible.',
      details
    );
  }

  if (heap === undefined && quota >= 1024) {
    return info(
      'app.heap-vs-quota',
      'V8 heap vs container',
      `No heap limit is configured for a ${quota} MB container.`,
      `Set NODE_OPTIONS=--max-old-space-size=${Math.floor(quota * 0.75)} to make the limit explicit${prod ? ' in production' : ''}.`,
      details
    );
  }

  return pass(
    'app.heap-vs-quota',
    'V8 heap vs container',
    heap === undefined ? 'No heap limit is configured.' : `Heap limit is ${heap} MB.`,
    undefined,
    details
  );
}

function checkHealthCheck(web: CfProcessResource | undefined): CfCheck {
  if (!web?.healthCheck?.type) {
    return info(
      'app.health-check',
      'Health check',
      'No health-check configuration was returned.',
      'Use an HTTP health check with the CAP /health endpoint.'
    );
  }

  const type = web.healthCheck.type;
  const details = {
    type,
    endpoint: web.healthCheck.endpoint,
    timeout: web.healthCheck.timeout,
    invocationTimeout: web.healthCheck.invocationTimeout,
  };
  const timeout = web.healthCheck.invocationTimeout ?? web.healthCheck.timeout;

  if (type === 'process') {
    return warn(
      'app.health-check',
      'Health check',
      'The web process uses a process health check, which only proves the process is alive.',
      'Use an http health check with the CAP /health endpoint so CF detects a wedged event loop.',
      details
    );
  }

  if (timeout === undefined || timeout > 60) {
    return info(
      'app.health-check',
      'Health check',
      `The ${type} health check has ${timeout === undefined ? 'no' : `a ${timeout}s`} timeout.`,
      'A long timeout delays restarts. Use /health with a short timeout for CAP services.',
      details
    );
  }

  return pass(
    'app.health-check',
    'Health check',
    `The ${type} health check is configured.`,
    undefined,
    details
  );
}

function checkNodeEnv(evidence: CfAppEvidence): CfCheck {
  if (!evidence.env.available) {
    return info(
      'app.node-env',
      'NODE_ENV',
      `The app environment is not readable: ${evidence.env.unavailableReason ?? 'insufficient permissions'}.`,
      'Use a SpaceDeveloper to read environment variables.'
    );
  }

  const value =
    evidence.env.variables.NODE_ENV ??
    evidence.env.runningSelected.NODE_ENV ??
    evidence.env.stagingSelected.NODE_ENV;

  if (value === 'production') {
    return pass('app.node-env', 'NODE_ENV', 'NODE_ENV is production.');
  }

  return warn(
    'app.node-env',
    'NODE_ENV',
    value ? `NODE_ENV is "${value}", not "production".` : 'NODE_ENV is not set.',
    'CAP runs development behavior outside the production profile, including mocked auth. Set NODE_ENV=production.'
  );
}

function checkNodeVersion(evidence: CfAppEvidence, now: Date): CfCheck {
  const detected = detectNodeMajor({
    variables: evidence.env.variables,
    staging: evidence.env.stagingSelected,
    running: evidence.env.runningSelected,
    droplet: evidence.droplet,
  });
  const eol = nodeEolInfo(detected.major, now);
  const details = {
    major: detected.major,
    source: detected.source,
    raw: detected.raw,
    eol: eol.eol,
    status: eol.status,
    daysUntilEol: eol.daysUntilEol,
  };

  if (eol.status === 'eol') {
    return fail(
      'app.node-version',
      'Node.js version',
      `Node.js ${detected.major} reached end of life on ${eol.eol}.`,
      'Update the nodejs buildpack or pin a supported Node.js version in package.json engines.',
      details
    );
  }

  if (eol.status === 'near-eol') {
    return warn(
      'app.node-version',
      'Node.js version',
      `Node.js ${detected.major} reaches end of life on ${eol.eol}.`,
      'Plan the upgrade to the next LTS before the end-of-life date.',
      details
    );
  }

  if (eol.status === 'supported') {
    return pass(
      'app.node-version',
      'Node.js version',
      `Node.js ${detected.major} is supported until ${eol.eol}.`,
      undefined,
      details
    );
  }

  return info(
    'app.node-version',
    'Node.js version',
    'The Node.js major version could not be determined from the droplet or environment.',
    'Set NODE_VERSION or include the runtime version in the buildpack detect output.',
    details
  );
}

function checkStack(evidence: CfAppEvidence): CfCheck {
  const stack = evidence.droplet?.stack;

  if (stack === 'cflinuxfs3') {
    return fail(
      'app.stack',
      'Stack',
      'The app runs on cflinuxfs3, which is deprecated.',
      'Restage on cflinuxfs4 or a supported stack.',
      { stack }
    );
  }

  if (stack === 'cflinuxfs4') {
    return pass('app.stack', 'Stack', 'The app runs on cflinuxfs4.', undefined, { stack });
  }

  return info('app.stack', 'Stack', stack ? `The stack is ${stack}.` : 'The stack is unknown.');
}

function checkSsh(evidence: CfAppEvidence, prod: boolean): CfCheck {
  if (evidence.sshEnabled === undefined) {
    return info('app.ssh', 'SSH access', 'SSH status is not available.');
  }

  if (evidence.sshEnabled) {
    return prod
      ? warn(
          'app.ssh',
          'SSH access',
          `SSH is enabled${evidence.sshReason ? ` (${evidence.sshReason})` : ''}.`,
          'Disable SSH for production apps unless break-glass access is required.'
        )
      : info(
          'app.ssh',
          'SSH access',
          `SSH is enabled${evidence.sshReason ? ` (${evidence.sshReason})` : ''}.`
        );
  }

  return pass('app.ssh', 'SSH access', 'SSH is disabled.');
}

function checkBindings(evidence: CfAppEvidence): CfCheck {
  if (evidence.bindingsAvailable === false) {
    return info(
      'app.bindings',
      'Service bindings',
      'Service binding data is not readable.',
      'Use a SpaceAuditor or SpaceDeveloper to read service credential bindings.'
    );
  }

  const hasRoutes = evidence.routes.length > 0;
  const xsuaa = evidence.bindings.find((binding) =>
    matches(binding, /xsuaa|identity|(^|[^a-z])ias([^a-z]|$)/i)
  );
  const destination = evidence.bindings.find((binding) => matches(binding, /destination/i));
  const connectivity = evidence.bindings.find((binding) => matches(binding, /connectivity/i));
  const onPremise = (evidence.destinations ?? []).filter(
    (entry) => entry.proxyType === 'OnPremise'
  );
  const details = {
    bindings: evidence.bindings.map((binding) => binding.name),
    hasRoutes,
    xsuaa: xsuaa?.name,
    destination: destination?.name,
    connectivity: connectivity?.name,
    onPremiseDestinations: onPremise.map((entry) => entry.name),
  };

  if (onPremise.length > 0 && !connectivity) {
    return fail(
      'app.bindings',
      'Service bindings',
      `Destination(s) ${onPremise.map((entry) => entry.name).join(', ')} use ProxyType=OnPremise but the app has no connectivity binding.`,
      'Bind a Connectivity service instance and restage the app.',
      details
    );
  }

  if (hasRoutes && !xsuaa) {
    return warn(
      'app.bindings',
      'Service bindings',
      'The app has routes but no XSUAA/identity binding.',
      'Bind an XSUAA or Identity Authentication service if the app authenticates users.',
      details
    );
  }

  if (destination && !connectivity && !evidence.destinations) {
    return warn(
      'app.bindings',
      'Service bindings',
      'A Destination binding exists without a Connectivity binding; the destination ProxyType could not be checked offline.',
      'Run `btp-health-check destination <name> --app <app>` to check OnPremise destinations.',
      details
    );
  }

  return pass(
    'app.bindings',
    'Service bindings',
    `${evidence.bindings.length} service binding(s) were found.`,
    undefined,
    details
  );
}

function checkServiceOperations(evidence: CfAppEvidence): CfCheck {
  const failed = evidence.serviceInstances.filter(
    (instance) => instance.lastOperation?.state === 'failed'
  );
  const inProgress = evidence.serviceInstances.filter((instance) =>
    /in.?progress/i.test(instance.lastOperation?.state ?? '')
  );
  const details = {
    failed: failed.map((instance) => instance.name),
    inProgress: inProgress.map((instance) => instance.name),
  };

  if (failed.length > 0) {
    return fail(
      'app.service-ops',
      'Service operations',
      `Service instance(s) ${failed.map((instance) => instance.name).join(', ')} failed their last operation.`,
      'Read the operation description and re-run the service operation after fixing the broker error.',
      details
    );
  }

  if (inProgress.length > 0) {
    return info(
      'app.service-ops',
      'Service operations',
      `${inProgress.length} service instance operation(s) are still in progress.`,
      'Wait for the operation to finish before diagnosing binding failures.',
      details
    );
  }

  return pass('app.service-ops', 'Service operations', 'No failed service operations were found.');
}

async function checkRoutes(evidence: CfAppEvidence, options: CfAssessOptions): Promise<CfCheck> {
  if (evidence.routes.length === 0) {
    return warn(
      'app.routes',
      'Routes',
      'The app has no routes.',
      'Map a route if this app is supposed to serve HTTP traffic.'
    );
  }

  if (options.probe !== true) {
    return pass(
      'app.routes',
      'Routes',
      `${evidence.routes.length} route(s) are mapped.`,
      undefined,
      { routes: evidence.routes.map((route) => route.url) }
    );
  }

  const probes = await probeRoutes(
    evidence.routes.map((route) => route.url),
    options
  );
  const failures = probes.filter((probe) => probe.result === 'fail');
  const warnings = probes.filter((probe) => probe.result === 'warn');
  const details = { probes };

  if (failures.length > 0) {
    return fail(
      'app.routes',
      'Routes',
      `${failures.length} route probe(s) failed.`,
      'Check the route mapping, app state and readiness health check.',
      details
    );
  }

  if (warnings.length > 0) {
    return warn(
      'app.routes',
      'Routes',
      `${warnings.length} route probe(s) returned an unexpected status.`,
      'Check the route target and authentication.',
      details
    );
  }

  return pass(
    'app.routes',
    'Routes',
    `${probes.length} route probe(s) were reachable.`,
    undefined,
    details
  );
}

function checkPlaintextSecrets(evidence: CfAppEvidence): CfCheck {
  if (!evidence.env.available) {
    return info(
      'app.plaintext-secrets',
      'Plaintext secrets',
      `The app environment is not readable: ${evidence.env.unavailableReason ?? 'insufficient permissions'}.`,
      'Use a SpaceDeveloper to inspect environment variable names.'
    );
  }

  const names = Object.keys(evidence.env.variables)
    .filter((name) => !name.startsWith('VCAP_'))
    .filter((name) => isSecretName(name))
    .sort();

  if (names.length === 0) {
    return pass(
      'app.plaintext-secrets',
      'Plaintext secrets',
      'No secret-looking user-provided environment variable names were found.'
    );
  }

  return warn(
    'app.plaintext-secrets',
    'Plaintext secrets',
    `Secret-looking user-provided env variable name(s): ${names.join(', ')}.`,
    'Move secrets to a user-provided service instance or the credential store. Values are never printed.',
    { names }
  );
}

function checkDeployment(evidence: CfAppEvidence): CfCheck {
  const deployment = evidence.deployment;

  if (!deployment) {
    return info('app.deployment', 'Deployment', 'No deployment record was found.');
  }

  const reason = deployment.statusReason ?? deployment.statusValue ?? 'UNKNOWN';
  const details = {
    guid: deployment.guid,
    statusValue: deployment.statusValue,
    statusReason: deployment.statusReason,
    updatedAt: deployment.updatedAt,
  };

  if (reason === 'CANCELED') {
    return warn(
      'app.deployment',
      'Deployment',
      'The latest deployment was canceled.',
      'Check the deployment logs and retry after fixing the failing step.',
      details
    );
  }

  if (reason === 'SUPERSEDED') {
    return info(
      'app.deployment',
      'Deployment',
      'The latest deployment was superseded.',
      undefined,
      details
    );
  }

  if (reason === 'DEPLOYED') {
    return pass(
      'app.deployment',
      'Deployment',
      'The latest deployment completed.',
      undefined,
      details
    );
  }

  return info(
    'app.deployment',
    'Deployment',
    `The latest deployment status is ${reason}.`,
    undefined,
    details
  );
}

function checkProject(evidence: CfAppEvidence, options: CfAssessOptions): CfCheck {
  const project = options.project;

  if (evidence.bindingsAvailable === false) {
    return info(
      'app.project-bindings',
      'Project requirements',
      'Service binding data is not readable, so project requirements cannot be cross-checked.',
      'Use a SpaceAuditor or SpaceDeveloper to read service credential bindings.'
    );
  }

  if (!project) {
    return info(
      'app.project-bindings',
      'Project requirements',
      'No project descriptor was provided.',
      'Pass --project . to cross-check mta.yaml and package.json against the app bindings.'
    );
  }

  const bindingNames = new Set(
    evidence.bindings.flatMap((binding) => [
      binding.name,
      binding.serviceInstanceName,
      binding.planName,
      binding.offeringName,
    ])
  );
  const mtaMissing = project.mtaResources.filter(
    (name) => !bindingNames.has(name) && ![...bindingNames].some((entry) => entry?.includes(name))
  );
  const requiresMissing = project.cdsRequires
    .filter((name) => !NON_SERVICE_REQUIRES.has(name))
    .filter(
      (name) => !bindingNames.has(name) && ![...bindingNames].some((entry) => entry?.includes(name))
    );
  const missing = [...new Set([...mtaMissing, ...requiresMissing])];

  if (missing.length > 0) {
    return warn(
      'app.project-bindings',
      'Project requirements',
      `The project declares ${missing.join(', ')} but the app has no matching binding.`,
      'Bind the missing service instance or remove the stale requirement.',
      { mtaMissing, requiresMissing }
    );
  }

  return pass(
    'app.project-bindings',
    'Project requirements',
    'All declared service requirements have a matching binding.'
  );
}

function checkStaging(evidence: CfAppEvidence): CfCheck {
  const latest = (evidence.builds ?? [])[0];

  if (!latest) {
    return info('app.staging', 'Staging', 'No build record was found.');
  }

  if (latest.state === 'FAILED') {
    return fail(
      'app.staging',
      'Staging failed',
      latest.error
        ? `The latest build failed: ${latest.error}`
        : 'The latest build failed without an error message.',
      'Read the staging logs and fix the buildpack, dependency or staging memory/disk limit.',
      {
        guid: latest.guid,
        state: latest.state,
        error: latest.error,
        stagingMemoryMb: latest.stagingMemoryMb,
        stagingDiskMb: latest.stagingDiskMb,
      }
    );
  }

  if (/STAGING|PENDING/i.test(latest.state ?? '')) {
    return info(
      'app.staging',
      'Staging',
      `The latest build is ${latest.state}.`,
      'Wait for staging to finish.'
    );
  }

  return pass(
    'app.staging',
    'Staging',
    `The latest build is ${latest.state ?? 'complete'}.`,
    undefined,
    {
      guid: latest.guid,
      state: latest.state,
    }
  );
}

function checkTasks(evidence: CfAppEvidence): CfCheck {
  const tasks = evidence.tasks ?? [];
  const failed = tasks.filter((task) => task.state === 'FAILED');
  const running = tasks.filter((task) => /RUNNING|PENDING|CANCELING/i.test(task.state ?? ''));

  if (failed.length > 0) {
    return fail(
      'app.tasks',
      'App tasks',
      `${failed.length} task(s) failed: ${failed.map((task) => task.name ?? task.guid).join(', ')}.`,
      'Read the task output and fix the deploy/migration command before restarting the app.',
      {
        tasks: failed.map((task) => ({
          name: task.name,
          failureReason: task.failureReason,
          createdAt: task.createdAt,
        })),
      }
    );
  }

  if (running.length > 0) {
    return info(
      'app.tasks',
      'App tasks',
      `${running.length} task(s) are pending or running.`,
      'Wait for the task to finish before restarting the app.'
    );
  }

  return pass('app.tasks', 'App tasks', 'No failed tasks were found.');
}

function checkCpu(stats: CfProcessStats[]): CfCheck {
  const samples = stats
    .map((entry) => ({
      index: entry.index,
      cpu: entry.cpuPercent,
      entitlement: entry.cpuEntitlementPercent,
    }))
    .filter((entry) => entry.cpu !== undefined || entry.entitlement !== undefined);
  const high = samples.filter(
    (entry) =>
      (entry.entitlement ?? 0) > 100 || ((entry.entitlement ?? 0) === 0 && (entry.cpu ?? 0) > 90)
  );

  if (high.length > 0) {
    return warn(
      'app.cpu',
      'CPU pressure',
      `${high.length} instance(s) are above the CPU threshold.`,
      'Inspect the event loop and scale instances or the process memory/CPU entitlement.',
      { instances: samples }
    );
  }

  if (samples.length === 0) {
    return info('app.cpu', 'CPU pressure', 'No CPU stats are available.');
  }

  return pass('app.cpu', 'CPU pressure', 'CPU usage is within the threshold.', undefined, {
    instances: samples,
  });
}

function checkLogRate(stats: CfProcessStats[]): CfCheck {
  const samples = stats
    .map((entry) => ({
      index: entry.index,
      rate: entry.logRateBytesPerSecond,
      limit: entry.logRateLimitBytesPerSecond,
    }))
    .filter(
      (entry): entry is { index: number; rate: number; limit: number } =>
        typeof entry.rate === 'number' && typeof entry.limit === 'number' && entry.limit > 0
    );
  const high = samples.filter((entry) => entry.rate / entry.limit >= 0.8);

  if (high.length > 0) {
    return warn(
      'app.log-rate',
      'Log rate',
      `${high.length} instance(s) use at least 80% of the log rate limit.`,
      'Reduce noisy logging or raise the log rate limit; log lines may be dropped.',
      { instances: samples }
    );
  }

  if (samples.length === 0) {
    return info('app.log-rate', 'Log rate', 'No log-rate stats are available.');
  }

  return pass('app.log-rate', 'Log rate', 'Log rate is within the threshold.', undefined, {
    instances: samples,
  });
}

function checkSidecars(evidence: CfAppEvidence, web: CfProcessResource | undefined): CfCheck {
  const sidecars = evidence.sidecars ?? [];
  const total = sidecars.reduce((sum, sidecar) => sum + (sidecar.memoryInMb ?? 0), 0);
  const details = {
    totalMemoryMb: total,
    processMemoryMb: web ? web.memoryInMb * web.instances : undefined,
    sidecars: sidecars.map((sidecar) => ({ name: sidecar.name, memoryInMb: sidecar.memoryInMb })),
  };

  if (sidecars.length === 0) {
    return pass('app.sidecars', 'Sidecars', 'No sidecars are attached.');
  }

  if (web && total >= web.memoryInMb * 0.5) {
    return warn(
      'app.sidecars',
      'Sidecars',
      `Sidecars use ${total} MB, which is a large share of the ${web.memoryInMb * web.instances} MB app memory.`,
      'Include sidecar memory when sizing the app and the space quota.',
      details
    );
  }

  return info(
    'app.sidecars',
    'Sidecars',
    `${sidecars.length} sidecar(s) use ${total} MB in total.`,
    'Include sidecar memory when sizing the app and the space quota.',
    details
  );
}

function checkReadiness(web: CfProcessResource | undefined, prod: boolean): CfCheck {
  if (!web || web.readinessHealthCheck?.type !== undefined) {
    return pass('app.readiness', 'Readiness check', 'A readiness check is configured.');
  }

  if (prod && web.instances > 1) {
    return info(
      'app.readiness',
      'Readiness check',
      'The multi-instance web process has no readiness health check.',
      'Add a readiness check so traffic is not routed to a starting instance.',
      { instances: web.instances }
    );
  }

  return pass('app.readiness', 'Readiness check', 'No readiness check is configured.');
}

function checkRecentChange(evidence: CfAppEvidence, now: Date): CfCheck {
  const events = evidence.auditEvents ?? [];
  const crashes = (evidence.crashEvents ?? [])
    .map((event) => event.createdAt)
    .filter((value) => value.length > 0)
    .sort();
  const latestCrash = crashes.at(-1);

  if (!latestCrash) {
    return pass('app.recent-change', 'Recent change', 'No crash window to correlate.');
  }

  const crashTime = new Date(latestCrash).getTime();
  const changes = events.filter((event) => {
    if (!/update|restage|start|stop|bind|unbind|deploy/i.test(event.type)) {
      return false;
    }

    const time = new Date(event.createdAt).getTime();
    return Number.isFinite(time) && time <= crashTime && crashTime - time <= 30 * 60000;
  });

  if (changes.length > 0) {
    return warn(
      'app.recent-change',
      'Recent change',
      `${changes.length} change event(s) happened within 30 minutes before the latest crash.`,
      'Correlate the change with the crash and consider rolling it back.',
      {
        crashAt: latestCrash,
        changes: changes.map((event) => ({ type: event.type, at: event.createdAt })),
      }
    );
  }

  return pass(
    'app.recent-change',
    'Recent change',
    'No change event precedes the crash window.',
    undefined,
    {
      crashAt: latestCrash,
      now: now.toISOString(),
    }
  );
}

function checkSpaceApps(
  evidence: CfSpaceEvidence,
  states: Map<string, string | undefined>,
  prod: boolean
): CfCheck {
  const counts: Record<string, number> = {};

  for (const state of states.values()) {
    const key = state ?? 'UNKNOWN';
    counts[key] = (counts[key] ?? 0) + 1;
  }

  if ((counts.CRASHED ?? 0) > 0) {
    return prod
      ? fail(
          'space.apps',
          'Apps',
          `${counts.CRASHED} app(s) are CRASHED.`,
          'Inspect each crashed app before scaling the space.',
          { counts }
        )
      : warn(
          'space.apps',
          'Apps',
          `${counts.CRASHED} app(s) are CRASHED.`,
          'Inspect each crashed app before scaling the space.',
          { counts }
        );
  }

  if ((counts.STOPPED ?? 0) > 0) {
    return info(
      'space.apps',
      'Apps',
      `${counts.STOPPED} app(s) are STOPPED.`,
      'Stopped apps may still consume service instances and routes.',
      { counts }
    );
  }

  return pass('space.apps', 'Apps', `${evidence.apps.length} app(s) are in the space.`, undefined, {
    counts,
  });
}

function checkSpaceInstances(evidence: CfSpaceEvidence): CfCheck {
  const single = evidence.apps.filter((app) => {
    const processes = evidence.processes.filter(
      (process) => process.appGuid === app.guid && process.type === 'web'
    );
    return processes.length === 1 && processes[0]?.instances === 1;
  });

  if (single.length > 0) {
    return warn(
      'space.instances',
      'Single-instance apps',
      `${single.length} app(s) run a single web instance: ${single.map((app) => app.name).join(', ')}.`,
      'Scale production apps to at least two instances.',
      { apps: single.map((app) => app.name) }
    );
  }

  return pass('space.instances', 'Single-instance apps', 'No single-instance web apps were found.');
}

function checkSpaceStacks(evidence: CfSpaceEvidence): CfCheck {
  const deprecated = evidence.apps.filter(
    (app) => evidence.droplets[app.guid]?.stack === 'cflinuxfs3'
  );
  const unknown = evidence.apps.filter((app) => !evidence.droplets[app.guid]?.stack);

  if (deprecated.length > 0) {
    return fail(
      'space.stacks',
      'Stacks',
      `${deprecated.length} app(s) run on cflinuxfs3: ${deprecated.map((app) => app.name).join(', ')}.`,
      'Restage these apps on cflinuxfs4.',
      { apps: deprecated.map((app) => app.name) }
    );
  }

  if (unknown.length > 0) {
    return info(
      'space.stacks',
      'Stacks',
      `The stack is unknown for ${unknown.length} app(s).`,
      'Use a SpaceAuditor to read droplets, or check the app details.',
      { unknown: unknown.map((app) => app.name) }
    );
  }

  return pass('space.stacks', 'Stacks', 'No app uses cflinuxfs3.');
}

function checkSpaceNodeEol(evidence: CfSpaceEvidence, now: Date): CfCheck {
  const eolApps: Array<{ app: string; major: number; eol?: string }> = [];
  const nearApps: Array<{ app: string; major: number; eol?: string }> = [];
  let unknown = 0;

  for (const app of evidence.apps) {
    const detail = evidence.appDetails?.[app.guid];
    const detected = detectNodeMajor({
      variables: detail?.env.variables,
      staging: detail?.env.stagingSelected,
      running: detail?.env.runningSelected,
      droplet: evidence.droplets[app.guid],
    });
    const eol = nodeEolInfo(detected.major, now);

    if (eol.status === 'eol' && detected.major !== undefined) {
      eolApps.push({ app: app.name, major: detected.major, eol: eol.eol });
    } else if (eol.status === 'near-eol' && detected.major !== undefined) {
      nearApps.push({ app: app.name, major: detected.major, eol: eol.eol });
    } else if (detected.major === undefined) {
      unknown += 1;
    }
  }

  if (eolApps.length > 0) {
    return fail(
      'space.node-eol',
      'Node.js end of life',
      `${eolApps.length} app(s) use an end-of-life Node.js: ${eolApps.map((entry) => `${entry.app} (${entry.major})`).join(', ')}.`,
      'Update the nodejs buildpack or pin a supported Node.js engine.',
      { eolApps, nearApps }
    );
  }

  if (nearApps.length > 0) {
    return warn(
      'space.node-eol',
      'Node.js end of life',
      `${nearApps.length} app(s) use a Node.js line that is close to end of life.`,
      'Plan the upgrade before the end-of-life date.',
      { nearApps }
    );
  }

  if (unknown > 0) {
    return info(
      'space.node-eol',
      'Node.js end of life',
      `The Node.js version could not be determined for ${unknown} app(s).`,
      'Set NODE_VERSION or include the runtime version in the buildpack detect output.'
    );
  }

  return pass(
    'space.node-eol',
    'Node.js end of life',
    'No end-of-life Node.js version was detected.'
  );
}

function checkOrphanedServices(evidence: CfSpaceEvidence): CfCheck {
  if (evidence.bindingsAvailable === false) {
    return info(
      'space.orphaned-services',
      'Orphaned service instances',
      'Service binding data is not readable, so orphaned instances cannot be determined.',
      'Use a SpaceAuditor to read service credential bindings.'
    );
  }

  const appBindings = new Map<string, number>();
  const keyBindings = new Map<string, number>();

  for (const binding of evidence.bindings) {
    const guid = binding.serviceInstanceGuid;

    if (!guid) {
      continue;
    }

    if (binding.type === 'key') {
      keyBindings.set(guid, (keyBindings.get(guid) ?? 0) + 1);
    } else {
      appBindings.set(guid, (appBindings.get(guid) ?? 0) + 1);
    }
  }

  const orphaned = evidence.serviceInstances.filter(
    (instance) =>
      (appBindings.get(instance.guid) ?? 0) === 0 && (keyBindings.get(instance.guid) ?? 0) === 0
  );

  if (orphaned.length > 0) {
    return info(
      'space.orphaned-services',
      'Orphaned service instances',
      `${orphaned.length} service instance(s) have no app binding and no service key: ${orphaned.map((instance) => instance.name).join(', ')}.`,
      'Delete unused instances to reduce cost and credential surface.',
      { instances: orphaned.map((instance) => instance.name) }
    );
  }

  return pass(
    'space.orphaned-services',
    'Orphaned service instances',
    'No orphaned service instances were found.'
  );
}

function checkSpaceServiceOperations(evidence: CfSpaceEvidence): CfCheck {
  const failed = evidence.serviceInstances.filter(
    (instance) => instance.lastOperation?.state === 'failed'
  );
  const inProgress = evidence.serviceInstances.filter((instance) =>
    /in.?progress/i.test(instance.lastOperation?.state ?? '')
  );

  if (failed.length > 0) {
    return fail(
      'space.service-ops',
      'Service operations',
      `${failed.length} service instance(s) failed their last operation: ${failed.map((instance) => instance.name).join(', ')}.`,
      'Read the operation description and re-run after fixing the broker error.',
      { failed: failed.map((instance) => instance.name) }
    );
  }

  if (inProgress.length > 0) {
    return info(
      'space.service-ops',
      'Service operations',
      `${inProgress.length} service operation(s) are in progress.`,
      'Wait before diagnosing bindings.',
      { inProgress: inProgress.map((instance) => instance.name) }
    );
  }

  return pass(
    'space.service-ops',
    'Service operations',
    'No failed service operations were found.'
  );
}

function checkSpaceSecurityGroups(evidence: CfSpaceEvidence): CfCheck {
  const groups = evidence.securityGroups ?? [];
  const running = groups.filter((group) => group.running === true);

  if (running.length === 0) {
    return warn(
      'space.security-groups',
      'Security groups',
      'The space has no running security groups.',
      'Attach the required egress security groups; otherwise outbound calls can fail.',
      { groups: groups.map((group) => group.name) }
    );
  }

  if (running.some((group) => group.hasPrivateCidr === true)) {
    return info(
      'space.security-groups',
      'Security groups',
      'At least one running security group allows a private CIDR.',
      'If a backend call still fails, check the exact host, port and protocol.',
      { groups: running.map((group) => ({ name: group.name, rules: group.rulesCount })) }
    );
  }

  return pass(
    'space.security-groups',
    'Security groups',
    `${running.length} running group(s) exist.`
  );
}

function checkBlueGreen(
  evidence: CfSpaceEvidence,
  appState: Map<string, string | undefined>
): CfCheck {
  const total = evidence.spaceQuota?.totalMemoryMb;

  if (!total) {
    return info(
      'space.blue-green-headroom',
      'Blue-green headroom',
      'No space memory quota is assigned.'
    );
  }

  const appMemory = new Map<string, number>();

  for (const process of evidence.processes) {
    if (appState.get(process.appGuid ?? '') === 'STOPPED') {
      continue;
    }

    const guid = process.appGuid ?? 'unknown';
    appMemory.set(guid, (appMemory.get(guid) ?? 0) + process.instances * process.memoryInMb);
  }

  const used = [...appMemory.values()].reduce((sum, value) => sum + value, 0);
  const largest = [...appMemory.values()].reduce((max, value) => Math.max(max, value), 0);
  const headroom = Math.max(0, total - used);
  const details = { usedMb: used, totalMb: total, headroomMb: headroom, largestAppMb: largest };

  if (largest > 0 && headroom < largest) {
    return warn(
      'space.blue-green-headroom',
      'Blue-green headroom',
      `Only ${headroom} MB is free, but the largest app needs ${largest} MB. A blue-green deploy needs 2x.`,
      'Free memory, raise the quota or use a rolling deploy.',
      details
    );
  }

  return pass(
    'space.blue-green-headroom',
    'Blue-green headroom',
    `${headroom} MB is free.`,
    undefined,
    details
  );
}

function checkUnmappedRoutes(evidence: CfSpaceEvidence): CfCheck {
  const unmapped = evidence.routes.filter((route) => route.destinationCount === 0);

  if (unmapped.length > 0) {
    return info(
      'space.unmapped-routes',
      'Unmapped routes',
      `${unmapped.length} route(s) have no destination: ${unmapped.map((route) => route.url).join(', ')}.`,
      'Delete unused routes or map them to the intended app.',
      { routes: unmapped.map((route) => route.url) }
    );
  }

  return pass('space.unmapped-routes', 'Unmapped routes', 'All routes have a destination.');
}

function checkServiceKeyHygiene(evidence: CfSpaceEvidence): CfCheck {
  if (evidence.bindingsAvailable === false) {
    return info(
      'space.service-keys',
      'Service keys',
      'Service binding data is not readable, so key counts cannot be determined.',
      'Use a SpaceAuditor to read service credential bindings.'
    );
  }

  const keys = new Map<string, number>();

  for (const binding of evidence.bindings) {
    if (binding.type === 'key' && binding.serviceInstanceGuid) {
      keys.set(binding.serviceInstanceGuid, (keys.get(binding.serviceInstanceGuid) ?? 0) + 1);
    }
  }

  const noisy = evidence.serviceInstances
    .map((instance) => ({ instance, count: keys.get(instance.guid) ?? 0 }))
    .filter((entry) => entry.count > 2);

  if (noisy.length > 0) {
    return warn(
      'space.service-keys',
      'Service keys',
      `Service instance(s) with more than two keys: ${noisy.map((entry) => `${entry.instance.name} (${entry.count})`).join(', ')}.`,
      'Delete unused keys and rotate credentials.',
      { counts: noisy.map((entry) => ({ name: entry.instance.name, count: entry.count })) }
    );
  }

  return pass('space.service-keys', 'Service keys', 'Service key counts are within the threshold.');
}

function checkSpaceQuota(
  evidence: CfSpaceEvidence,
  appState: Map<string, string | undefined>
): CfCheck {
  const quota = evidence.spaceQuota;
  const orgQuota = evidence.orgQuota;
  const orgUsage = evidence.orgUsage;
  const usedMb = evidence.processes
    .filter((process) => appState.get(process.appGuid ?? '') !== 'STOPPED')
    .reduce((total, process) => total + process.instances * process.memoryInMb, 0);
  const spaceRatio = quota?.totalMemoryMb ? usedMb / quota.totalMemoryMb : undefined;
  const orgRatio =
    orgQuota?.totalMemoryMb && orgUsage?.memoryInMb !== undefined
      ? orgUsage.memoryInMb / orgQuota.totalMemoryMb
      : undefined;
  const details = {
    usedMb,
    totalMb: quota?.totalMemoryMb,
    ratio: spaceRatio === undefined ? undefined : Number(spaceRatio.toFixed(3)),
    name: quota?.name,
    orgUsedMb: orgUsage?.memoryInMb,
    orgTotalMb: orgQuota?.totalMemoryMb,
    orgRatio: orgRatio === undefined ? undefined : Number(orgRatio.toFixed(3)),
    serviceInstances: evidence.serviceInstances.length,
    totalServiceInstances: quota?.totalServiceInstances,
    keys: evidence.bindings.filter((binding) => binding.type === 'key').length,
    totalServiceKeys: quota?.totalServiceKeys,
  };

  if (spaceRatio === undefined && orgRatio === undefined) {
    return info('space.quota', 'Space quota', 'No space or organization memory quota is assigned.');
  }

  if ((spaceRatio ?? 0) >= 0.8 || (orgRatio ?? 0) >= 0.8) {
    const cause =
      (spaceRatio ?? 0) >= 0.8
        ? `Apps use ${usedMb} MB of the ${quota?.totalMemoryMb} MB space quota (${((spaceRatio ?? 0) * 100).toFixed(1)}%).`
        : `The organization uses ${orgUsage?.memoryInMb} MB of the ${orgQuota?.totalMemoryMb} MB quota (${((orgRatio ?? 0) * 100).toFixed(1)}%).`;
    return warn(
      'space.quota',
      'Space quota',
      cause,
      'Raise the quota or remove unused app memory before the next deployment.',
      details
    );
  }

  return pass(
    'space.quota',
    'Space quota',
    spaceRatio === undefined
      ? `The organization uses ${orgUsage?.memoryInMb} MB of the ${orgQuota?.totalMemoryMb} MB quota.`
      : `Apps use ${usedMb} MB of the ${quota?.totalMemoryMb} MB space quota.`,
    undefined,
    details
  );
}

async function checkDeepAppChecks(
  evidence: CfSpaceEvidence,
  options: CfAssessOptions
): Promise<CfCheck> {
  if (!evidence.appDetails) {
    return info(
      'space.deep',
      'Deep app checks',
      'Deep app checks were not requested.',
      'Pass --deep to run the full app assessment for each app.'
    );
  }

  const reports = await Promise.all(
    Object.entries(evidence.appDetails).map(async ([name, appEvidence]) => {
      return [name, await assessApp(appEvidence, options)] as const;
    })
  );
  const failures = reports
    .filter(([, report]) => report.status === 'fail')
    .map(([key, report]) => [report.app ?? key, report] as const);
  const warnings = reports
    .filter(([, report]) => report.status === 'warn')
    .map(([key, report]) => [report.app ?? key, report] as const);

  if (failures.length > 0) {
    return fail(
      'space.deep',
      'Deep app checks',
      `${failures.length} app(s) have failing checks: ${failures.map(([name]) => name).join(', ')}.`,
      'Run `btp-health-check app <name>` for the detailed checks.',
      { failures: failures.map(([name]) => name) }
    );
  }

  if (warnings.length > 0) {
    return warn(
      'space.deep',
      'Deep app checks',
      `${warnings.length} app(s) have warnings.`,
      'Run `btp-health-check app <name>` for the detailed checks.',
      { warnings: warnings.map(([name]) => name) }
    );
  }

  return pass('space.deep', 'Deep app checks', 'All deep app checks passed.');
}

async function probeRoutes(
  routes: string[],
  options: CfAssessOptions
): Promise<
  Array<{ url: string; status: number; result: 'pass' | 'warn' | 'fail'; error?: string }>
> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10000;
  const max = options.maxRouteProbes ?? 10;
  const results: Array<{
    url: string;
    status: number;
    result: 'pass' | 'warn' | 'fail';
    error?: string;
  }> = [];

  for (const route of routes.slice(0, max)) {
    const url = /^https?:\/\//i.test(route) ? route : `https://${route}`;

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { accept: 'text/html,application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const status = response.status;
      const result =
        status >= 200 && status < 500 && status !== 404 && status !== 429
          ? 'pass'
          : status === 404 || status >= 500
            ? 'fail'
            : 'warn';

      results.push({ url, status, result });
    } catch (error) {
      results.push({
        url,
        status: 0,
        result: 'fail',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}

function matches(binding: CfAppEvidence['bindings'][number], pattern: RegExp): boolean {
  return (
    [binding.name, binding.serviceInstanceName, binding.planName, binding.offeringName]
      .filter((value): value is string => Boolean(value))
      .some((value) => pattern.test(value)) || binding.tags.some((tag) => pattern.test(tag))
  );
}

function within(lastAt: string | undefined, now: Date, hours: number): boolean {
  if (!lastAt) {
    return false;
  }

  const time = new Date(lastAt).getTime();
  return Number.isFinite(time) && now.getTime() - time <= hours * 3600000;
}

function buildReport(
  command: 'app' | 'space',
  target: CfTargetInfo,
  checks: CfCheck[],
  name: string,
  details: Record<string, unknown>
): CfAssessmentReport {
  const summary = summarize(checks);
  const nextSteps = command === 'app' ? APP_NEXT : SPACE_NEXT;

  for (const check of checks) {
    check.evidence ??= check.details;
    check.next = nextSteps[check.id]?.map((entry) =>
      entry.replaceAll('<app>', name).replaceAll('<root>', '.')
    );
  }

  return {
    tool: PLUGIN_NAME,
    command,
    generatedAt: new Date().toISOString(),
    target,
    app: command === 'app' ? name : undefined,
    status: summary.fail > 0 ? 'fail' : summary.warn > 0 ? 'warn' : 'pass',
    checks,
    summary,
    details: { ...details, name },
  };
}

function summarize(checks: CfCheck[]): CfAssessmentSummary {
  const summary: CfAssessmentSummary = {
    pass: 0,
    warn: 0,
    fail: 0,
    info: 0,
    skip: 0,
    total: checks.length,
  };

  for (const check of checks) {
    summary[check.status] += 1;
  }

  return summary;
}

function pass(
  id: string,
  title: string,
  cause?: string,
  fix?: string,
  details?: Record<string, unknown>
): CfCheck {
  return { id, title, status: 'pass', cause, fix, docs: `${DOCS_BASE}${id}`, details };
}

function info(
  id: string,
  title: string,
  cause?: string,
  fix?: string,
  details?: Record<string, unknown>
): CfCheck {
  return {
    id,
    title,
    status: 'info',
    severity: 'info',
    cause,
    fix,
    docs: `${DOCS_BASE}${id}`,
    details,
  };
}

function warn(
  id: string,
  title: string,
  cause?: string,
  fix?: string,
  details?: Record<string, unknown>
): CfCheck {
  return {
    id,
    title,
    status: 'warn',
    severity: 'warn',
    cause,
    fix,
    docs: `${DOCS_BASE}${id}`,
    details,
  };
}

function fail(
  id: string,
  title: string,
  cause?: string,
  fix?: string,
  details?: Record<string, unknown>
): CfCheck {
  return {
    id,
    title,
    status: 'fail',
    severity: 'fail',
    cause,
    fix,
    docs: `${DOCS_BASE}${id}`,
    details,
  };
}
