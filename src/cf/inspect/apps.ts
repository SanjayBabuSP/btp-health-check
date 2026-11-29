import type { CfClient } from '../client';
import { collectAppEvidence, resolveApp, resolveSpaceGuidByName } from '../evidence';
import type {
  CfAppDetail,
  CfAppSummary,
  CfEnvSummary,
  CfEnvironment,
  CfProcessStats,
  CfTargetInfo,
} from '../types';
import type { ReportFinding } from '../../report/types';
import { finding, readNumber, readRecords, readRelationshipGuid, readString } from './util';
import { isSecretName, redactSecret } from '../../utils';
import { redactText } from '../redact';

/** Collects one row per app in the targeted space. */
export async function collectApps(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<CfAppSummary[]> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const [apps, processes] = await Promise.all([
    client.list<Record<string, unknown>>(`/v3/apps?space_guids=${spaceGuid}&per_page=5000`),
    client.list<Record<string, unknown>>(`/v3/processes?space_guids=${spaceGuid}&per_page=5000`),
  ]);
  const processByApp = new Map<string, Record<string, unknown>[]>();

  for (const process of processes) {
    const guid = readRelationshipGuid(process, 'app');
    processByApp.set(guid ?? 'unknown', [...(processByApp.get(guid ?? 'unknown') ?? []), process]);
  }

  const summaries = await Promise.all(
    apps.slice(0, 200).map(async (app) => {
      const guid = readString(app, 'guid') ?? 'unknown';
      const appProcesses = processByApp.get(guid) ?? [];
      const web = appProcesses.find((process) => readString(process, 'type') === 'web');
      const stats = web ? await readStats(client, readString(web, 'guid') ?? '') : [];
      const routes = await readAppRoutes(client, guid);

      return {
        guid,
        name: readString(app, 'name') ?? 'unnamed',
        state: readString(app, 'state'),
        instances: appProcesses.reduce(
          (total, process) => total + (readNumber(process, 'instances') ?? 0),
          0
        ),
        memoryInMb: appProcesses.reduce(
          (total, process) =>
            total +
            (readNumber(process, 'instances') ?? 0) * (readNumber(process, 'memory_in_mb') ?? 0),
          0
        ),
        diskInMb: appProcesses.reduce(
          (total, process) =>
            total +
            (readNumber(process, 'instances') ?? 0) * (readNumber(process, 'disk_in_mb') ?? 0),
          0
        ),
        processTypes: appProcesses
          .map((process) => readString(process, 'type'))
          .filter((value): value is string => Boolean(value)),
        routes,
        crashedInstances: stats.filter((entry) => entry.state === 'CRASHED').length,
        downInstances: stats.filter((entry) => entry.state === 'DOWN').length,
        maxMemoryRatio: maxRatio(stats, 'memBytes', 'memQuotaBytes'),
        maxDiskRatio: maxRatio(stats, 'diskBytes', 'diskQuotaBytes'),
      };
    })
  );

  return summaries.sort((left, right) => left.name.localeCompare(right.name));
}

/** Analyses the app list for crashes, stopped apps and sizing risk. */
export function analyzeApps(
  apps: CfAppSummary[],
  options: { env?: CfEnvironment } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const crashed = apps.filter((app) => (app.crashedInstances ?? 0) + (app.downInstances ?? 0) > 0);

  if (crashed.length > 0) {
    findings.push(
      finding('fail', 'cf.apps.crashed', 'Crashed or down app instances', {
        cause: `${crashed.length} app(s) have CRASHED or DOWN instances: ${crashed
          .map((app) => app.name)
          .join(', ')}.`,
        fix: 'Run `btp-health-check cf app <name>` and `btp-health-check cf logs <name> --errors`.',
        evidence: {
          apps: crashed.map((app) => ({
            name: app.name,
            crashed: app.crashedInstances,
            down: app.downInstances,
          })),
        },
        next: ['btp-health-check cf app <name>', 'btp-health-check cf events <name>'],
      })
    );
  }

  const stopped = apps.filter((app) => app.state === 'STOPPED');

  if (stopped.length > 0) {
    findings.push(
      finding(options.env === 'prod' ? 'warn' : 'info', 'cf.apps.stopped', 'Stopped apps', {
        cause: `${stopped.length} app(s) are STOPPED: ${stopped.map((app) => app.name).join(', ')}.`,
        fix: 'Start apps that should serve traffic, or delete unused apps.',
        evidence: { apps: stopped.map((app) => app.name) },
        next: ['cf start <name>'],
      })
    );
  }

  const single = apps.filter((app) => app.instances === 1);

  if (single.length > 0) {
    findings.push(
      finding('warn', 'cf.apps.single-instance', 'Single-instance apps', {
        cause: `${single.length} app(s) run a single instance.`,
        fix: 'Scale production apps to at least two instances for rolling restarts.',
        evidence: { apps: single.map((app) => app.name) },
        next: ['cf scale <name> -i 2'],
      })
    );
  }

  const highMemory = apps.filter((app) => (app.maxMemoryRatio ?? 0) >= 0.85);

  if (highMemory.length > 0) {
    findings.push(
      finding('warn', 'cf.apps.memory', 'High memory usage', {
        cause: `${highMemory.length} app(s) use at least 85% of their memory quota.`,
        fix: 'Inspect the memory trend before scaling; use `btp-health-check memory explain`.',
        evidence: {
          apps: highMemory.map((app) => ({
            name: app.name,
            ratio: app.maxMemoryRatio,
          })),
        },
        next: ['btp-health-check memory explain <name>'],
      })
    );
  }

  if (apps.length === 0) {
    findings.push(
      finding('info', 'cf.apps.empty', 'No apps in the space', {
        cause: 'The targeted space has no apps.',
      })
    );
  }

  return findings;
}

/** Collects detailed process, route and droplet state for one app. */
export async function collectAppDetail(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  spaceName?: string
): Promise<CfAppDetail> {
  const evidence = await collectAppEvidence(client, target, name, { spaceName });
  const processes = evidence.processes.map(
    (process) => evidence.processDetails[process.type] ?? process
  );

  return {
    guid: evidence.app.guid,
    name: evidence.app.name,
    state: evidence.app.state,
    processes,
    stats: evidence.stats,
    routes: evidence.routes,
    droplet: evidence.droplet,
    sshEnabled: evidence.sshEnabled,
  };
}

/** Analyses one app, including per-instance CPU, log rate, memory and uptime. */
export function analyzeAppDetail(
  app: CfAppDetail,
  options: { env?: CfEnvironment } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const instances = Object.values(app.stats).flat();
  const crashed = instances.filter((entry) => entry.state === 'CRASHED' || entry.state === 'DOWN');

  if (crashed.length > 0) {
    findings.push(
      finding('fail', 'cf.app.instance-health', 'Crashed or down instances', {
        cause: `${crashed.length} instance(s) are CRASHED or DOWN.`,
        fix: 'Read the application logs and crash evidence before scaling memory.',
        evidence: { states: instances.map((entry) => entry.state) },
        next: ['btp-health-check cf logs <app> --errors', 'btp-health-check cf events <app>'],
      })
    );
  }

  if (app.state === 'STOPPED') {
    findings.push(
      finding(options.env === 'prod' ? 'warn' : 'info', 'cf.app.stopped', 'App is stopped', {
        cause: 'The app is STOPPED and serves no traffic.',
        fix: 'Start the app after checking the last deployment.',
        next: ['cf start <app>'],
      })
    );
  }

  const cpu = instances
    .map((entry) => ({
      index: entry.index,
      cpu: entry.cpuPercent,
      entitlement: entry.cpuEntitlementPercent,
    }))
    .filter((entry) => entry.cpu !== undefined || entry.entitlement !== undefined);
  const highCpu = cpu.filter(
    (entry) =>
      (entry.entitlement ?? 0) > 100 || ((entry.entitlement ?? 0) === 0 && (entry.cpu ?? 0) > 90)
  );

  if (highCpu.length > 0) {
    findings.push(
      finding('warn', 'app.cpu', 'Sustained CPU pressure', {
        cause: `${highCpu.length} instance(s) are above the CPU threshold.`,
        fix: 'Inspect the event loop and scale instances or the process memory/CPU entitlement.',
        evidence: { instances: cpu },
        next: ['btp-health-check cf app <app> --format json', 'cf scale <app> -i 2'],
      })
    );
  }

  const logRates = instances
    .map((entry) => ({
      index: entry.index,
      rate: entry.logRateBytesPerSecond,
      limit: entry.logRateLimitBytesPerSecond,
    }))
    .filter(
      (entry): entry is { index: number; rate: number; limit: number } =>
        typeof entry.rate === 'number' && typeof entry.limit === 'number' && entry.limit > 0
    );
  const highLogRate = logRates.filter((entry) => entry.rate / entry.limit >= 0.8);

  if (highLogRate.length > 0) {
    findings.push(
      finding('warn', 'app.log-rate', 'Log rate limit is nearly reached', {
        cause: `${highLogRate.length} instance(s) use at least 80% of the log rate limit; log lines may be dropped.`,
        fix: 'Reduce noisy logging or raise the log rate limit.',
        evidence: { instances: logRates },
        next: ['btp-health-check cf logs <app> --errors'],
      })
    );
  }

  const memoryRatio = maxRatio(instances, 'memBytes', 'memQuotaBytes');
  const diskRatio = maxRatio(instances, 'diskBytes', 'diskQuotaBytes');

  if (memoryRatio !== undefined && memoryRatio >= 0.85) {
    findings.push(
      finding(memoryRatio >= 0.9 ? 'fail' : 'warn', 'app.memory-usage', 'High memory usage', {
        cause: `Peak memory is ${(memoryRatio * 100).toFixed(1)}% of the quota.`,
        fix: 'Check the memory trend and the V8 heap limit before scaling.',
        evidence: { ratio: Number(memoryRatio.toFixed(3)) },
        next: ['btp-health-check memory explain <app>'],
      })
    );
  }

  if (diskRatio !== undefined && diskRatio >= 0.85) {
    findings.push(
      finding(diskRatio >= 0.9 ? 'fail' : 'warn', 'app.disk-usage', 'High disk usage', {
        cause: `Peak disk usage is ${(diskRatio * 100).toFixed(1)}% of the quota.`,
        fix: 'Clean temporary files or raise the disk quota.',
        evidence: { ratio: Number(diskRatio.toFixed(3)) },
      })
    );
  }

  for (const process of app.processes) {
    if (process.healthCheck?.type === 'process') {
      findings.push(
        finding('warn', 'app.health-check', 'Process health check in use', {
          cause: `The ${process.type} process uses a process health check.`,
          fix: 'Use an http health check so CF detects a wedged event loop.',
          evidence: { process: process.type, type: process.healthCheck.type },
          next: ['btp-health-check cf health-check <app>'],
        })
      );
    }

    if (
      options.env === 'prod' &&
      process.instances > 1 &&
      process.readinessHealthCheck?.type === undefined
    ) {
      findings.push(
        finding('info', 'app.readiness', 'No readiness health check', {
          cause: `The ${process.type} process has multiple instances but no readiness health check.`,
          fix: 'Configure a readiness health check to avoid routing traffic to a starting instance.',
          evidence: { process: process.type, instances: process.instances },
          next: ['btp-health-check cf health-check <app>'],
        })
      );
    }
  }

  if (app.sshEnabled === true) {
    findings.push(
      finding(options.env === 'prod' ? 'warn' : 'info', 'app.ssh', 'SSH is enabled', {
        cause: 'SSH access is enabled for the app.',
        fix: 'Disable SSH in production unless break-glass access is required.',
        next: ['cf disable-ssh <app>'],
      })
    );
  }

  if (app.routes.length === 0) {
    findings.push(
      finding('warn', 'app.routes', 'No routes', {
        cause: 'The app has no routes.',
        fix: 'Map a route if the app should serve HTTP traffic.',
        next: ['btp-health-check cf routes'],
      })
    );
  }

  if (findings.length === 0) {
    findings.push(
      finding('pass', 'cf.app.healthy', 'App looks healthy', {
        cause: 'No crashed instances, CPU, log-rate, memory or disk pressure were found.',
        evidence: { processes: app.processes.length, instances: instances.length },
      })
    );
  }

  return findings;
}

/** Collects a redacted environment summary for one app. */
export async function collectEnv(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  spaceName?: string
): Promise<CfEnvSummary> {
  const app = await resolveApp(client, target, name, spaceName);
  const body = await client.get<Record<string, unknown>>(`/v3/apps/${app.guid}/env`);
  const variables = readStringRecord(body.environment_variables);
  const staging = readStringRecord(body.staging_env_json);
  const running = readStringRecord(body.running_env_json);
  const environment: Record<string, string> = {};

  for (const [key, value] of Object.entries(variables).sort(([left], [right]) =>
    left.localeCompare(right)
  )) {
    environment[key] = isSecretName(key) ? redactSecret(value) : redactText(value);
  }

  return {
    app: app.name,
    available: true,
    environment,
    vcapServices: vcapLabels(body.system_env_json),
    nodeEnv: variables.NODE_ENV ?? running.NODE_ENV ?? staging.NODE_ENV,
    nodeOptions: variables.NODE_OPTIONS ?? running.NODE_OPTIONS ?? staging.NODE_OPTIONS,
  };
}

/** Analyses environment variable names and runtime settings. */
export function analyzeEnv(env: CfEnvSummary): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const secretNames = Object.keys(env.environment).filter((name) => isSecretName(name));

  if (secretNames.length > 0) {
    findings.push(
      finding('warn', 'app.plaintext-secrets', 'Plaintext secrets in user env', {
        cause: `Secret-looking environment variable name(s): ${secretNames.join(', ')}. Values are redacted.`,
        fix: 'Move secrets to a user-provided service or the credential store.',
        evidence: { names: secretNames },
        next: ['btp-health-check cf env <app>'],
      })
    );
  }

  if (env.nodeEnv !== 'production') {
    findings.push(
      finding('warn', 'app.node-env', 'NODE_ENV is not production', {
        cause: env.nodeEnv ? `NODE_ENV is "${env.nodeEnv}".` : 'NODE_ENV is not set.',
        fix: 'Set NODE_ENV=production so CAP does not enable development behavior.',
        evidence: { nodeEnv: env.nodeEnv },
        next: ['cf set-env <app> NODE_ENV production', 'cf restage <app>'],
      })
    );
  }

  if (env.nodeOptions) {
    findings.push(
      finding('info', 'cf.env.node-options', 'NODE_OPTIONS is set', {
        cause: 'NODE_OPTIONS is visible in the running environment.',
        evidence: { nodeOptions: redactText(env.nodeOptions) },
      })
    );
  }

  if (env.vcapServices.length > 0) {
    findings.push(
      finding('info', 'cf.env.vcap-services', 'VCAP_SERVICES labels', {
        cause: `The app is bound to ${env.vcapServices.length} service label(s). Values are redacted.`,
        evidence: { labels: env.vcapServices },
      })
    );
  }

  if (findings.length === 0) {
    findings.push(
      finding('pass', 'cf.env.healthy', 'Environment looks safe', {
        cause: 'No plaintext secret names or non-production NODE_ENV were found.',
      })
    );
  }

  return findings;
}

async function requireSpaceGuid(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<string> {
  const guid =
    spaceName && spaceName !== target.space
      ? await resolveSpaceGuidByName(client, spaceName, target.organizationGuid)
      : target.spaceGuid;

  if (!guid) {
    throw new Error('No space is targeted. Run `cf target -s <space>` or pass `--space <name>`.');
  }

  return guid;
}

async function readAppRoutes(client: CfClient, appGuid: string): Promise<string[]> {
  try {
    const routes = await client.list<Record<string, unknown>>(`/v3/apps/${appGuid}/routes`);
    return routes
      .map((route) => readString(route, 'url'))
      .filter((value): value is string => Boolean(value))
      .sort();
  } catch {
    return [];
  }
}

async function readStats(client: CfClient, processGuid: string): Promise<CfProcessStats[]> {
  if (!processGuid) {
    return [];
  }

  try {
    const body = await client.get<Record<string, unknown>>(`/v3/processes/${processGuid}/stats`);
    const resources = readRecords(body.resources);
    return resources.map((entry) => {
      const usage = readRecords([entry.usage])[0] ?? {};

      return {
        processType: readString(entry, 'type'),
        index: readNumber(entry, 'index') ?? 0,
        state: readString(entry, 'state'),
        memBytes: readNumber(usage, 'mem'),
        memQuotaBytes: readNumber(entry, 'mem_quota'),
        diskBytes: readNumber(usage, 'disk'),
        diskQuotaBytes: readNumber(entry, 'disk_quota'),
        uptimeSeconds: readNumber(entry, 'uptime'),
        cpuPercent: readNumber(usage, 'cpu'),
        cpuEntitlementPercent: readNumber(usage, 'cpu_entitlement'),
        logRateBytesPerSecond: readNumber(usage, 'log_rate'),
        logRateLimitBytesPerSecond: readNumber(entry, 'log_rate_limit'),
        details: readString(entry, 'details'),
        isolationSegment: readString(entry, 'isolation_segment'),
        host: readString(entry, 'host'),
      };
    });
  } catch {
    return [];
  }
}

function maxRatio<K extends keyof CfProcessStats>(
  stats: CfProcessStats[],
  usedKey: K,
  quotaKey: K
): number | undefined {
  const ratios = stats
    .map((entry) => {
      const used = entry[usedKey];
      const quota = entry[quotaKey];
      return typeof used === 'number' && typeof quota === 'number' && quota > 0
        ? used / quota
        : undefined;
    })
    .filter((value): value is number => value !== undefined);

  return ratios.length > 0 ? Math.max(...ratios) : undefined;
}

function vcapLabels(value: unknown): string[] {
  const record = readRecords([value])[0];
  const services = record && readRecords([record.VCAP_SERVICES])[0];

  if (!services) {
    return [];
  }

  return Object.keys(services).sort();
}

function readStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const result: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      result[key] = String(entry);
    }
  }

  return result;
}
