import path from 'node:path';
import { cfCliRunner, createCfClient, type CfClient } from '../client';
import { createFixtureRunner } from '../fixtures';
import { readCfConfig, runPreflight } from '../preflight';
import { openFixtureBundle } from '../record';
import { collectAppEvidence, resolveApp } from '../evidence';
import { assessApp } from '../assess';
import { loadAppDestinations } from '../destination';
import { fromCfAssessment, fromMemoryAnalysis } from '../../report/adapters';
import { explainCfCrash } from '../../memory/analyze';
import { parseMaxOldSpaceSize } from '../../memory/cgroup';
import type { MemoryAnalysis } from '../../memory/types';
import { createTimeline, type TimelineEntry } from '../timeline';
import { rankRootCauses, type RootCauseCandidate } from '../doctor';
import type { CfEnvironment, CfRunner, CfTargetInfo } from '../types';
import type { FixtureIndex } from '../fixtures';
import type { Report, ReportFinding } from '../../report/types';
import {
  collectAppDetail,
  collectApps,
  collectEnv,
  analyzeAppDetail,
  analyzeApps,
  analyzeEnv,
} from './apps';
import {
  collectBuilds,
  collectBuildpacks,
  collectDroplets,
  collectHealthChecks,
  collectManifest,
  collectPackages,
  collectRevisions,
  collectSidecars,
  collectStacks,
  analyzeBuildpacks,
  analyzeBuilds,
  analyzeDroplets,
  analyzeHealthChecks,
  analyzeManifest,
  analyzePackages,
  analyzeRevisions,
  analyzeSidecars,
  analyzeStacks,
} from './builds';
import { collectEvents, collectLogs, analyzeEvents, analyzeLogs } from './events';
import { collectGet, analyzeGet } from './get';
import { collectMarketplace, analyzeMarketplace } from './marketplace';
import { collectQuota, analyzeQuota } from './quota';
import { collectRoles, analyzeRoles, userIdFromToken, userNameFromToken } from './roles';
import { collectRoutes, analyzeRoutes } from './routes';
import { collectSecurityGroups, analyzeSecurityGroups } from './security-groups';
import { collectService, collectServices, analyzeService, analyzeServices } from './services';
import { analyzeTarget } from './target';
import { collectTasks, analyzeTasks } from './tasks';
import type {
  CfAppDetail,
  CfAppSummary,
  CfBuildEvidence,
  CfBuildpackEvidence,
  CfDropletEvidence,
  CfEnvSummary,
  CfEventEvidence,
  CfHealthCheckProcess,
  CfLogLine,
  CfMarketplaceOffering,
  CfPackageEvidence,
  CfQuotaSummary,
  CfRevisionEvidence,
  CfRoleSummary,
  CfSecurityGroupEvidence,
  CfServiceDetail,
  CfServiceSummary,
  CfSidecarEvidence,
  CfSpaceRoute,
  CfStackEvidence,
  CfTaskEvidence,
} from '../types';
import { buildInspectReport, finding, isPermissionError, permissionFinding } from './util';

/** Options for the read-only CF inspector. */
export interface CfInspectorOptions {
  runner?: CfRunner;
  from?: string;
  space?: string;
  client?: CfClient;
  target?: CfTargetInfo;
  accessToken?: string;
  userGuid?: string;
  env?: CfEnvironment;
  homeDir?: string;
  now?: Date;
  onWarning?: (message: string) => void;
}

/** The read-only inspector used by the `cf` command group and library users. */
export interface CfInspector {
  target(): Promise<Report<CfTargetInfo>>;
  whoami(): Promise<Report<CfRoleSummary>>;
  apps(): Promise<Report<CfAppSummary[]>>;
  app(name: string): Promise<Report<CfAppDetail>>;
  env(name: string): Promise<Report<CfEnvSummary>>;
  events(
    name: string,
    opts?: { types?: string[]; limit?: number }
  ): Promise<Report<CfEventEvidence[]>>;
  logs(
    name: string,
    opts?: { errorsOnly?: boolean; sources?: string[] }
  ): Promise<Report<CfLogLine[]>>;
  services(): Promise<Report<CfServiceSummary[]>>;
  service(name: string): Promise<Report<CfServiceDetail>>;
  serviceKeys(name: string): Promise<Report<CfServiceDetail>>;
  routes(): Promise<Report<CfSpaceRoute[]>>;
  tasks(name: string): Promise<Report<CfTaskEvidence[]>>;
  builds(name: string): Promise<Report<CfBuildEvidence[]>>;
  droplets(name: string): Promise<Report<CfDropletEvidence[]>>;
  packages(name: string): Promise<Report<CfPackageEvidence[]>>;
  revisions(name: string): Promise<Report<CfRevisionEvidence[]>>;
  sidecars(name: string): Promise<Report<CfSidecarEvidence[]>>;
  manifest(name: string): Promise<Report<{ manifest: string; secretNames: string[] }>>;
  healthCheck(name: string): Promise<Report<CfHealthCheckProcess[]>>;
  stacks(): Promise<Report<CfStackEvidence[]>>;
  buildpacks(
    name?: string
  ): Promise<Report<{ buildpacks: CfBuildpackEvidence[]; pinned: string[] }>>;
  securityGroups(): Promise<Report<CfSecurityGroupEvidence[]>>;
  quota(): Promise<Report<CfQuotaSummary>>;
  marketplace(offering?: string): Promise<Report<CfMarketplaceOffering[]>>;
  get(path: string): Promise<Report<unknown>>;
  timeline(
    name: string,
    opts?: { sinceHours?: number }
  ): Promise<Report<{ entries: TimelineEntry[]; sinceHours: number }>>;
  doctor(
    name: string,
    opts?: { sinceHours?: number }
  ): Promise<
    Report<{
      rootCauseCandidates: RootCauseCandidate[];
      timeline: TimelineEntry[];
      memory?: MemoryAnalysis;
    }>
  >;
}

/** Creates a read-only CF inspector (live CLI, recorded bundle or injected client). */
export function createCfInspector(options: CfInspectorOptions = {}): CfInspector {
  const fixtureDir = options.from ? path.resolve(options.from) : undefined;
  const fixture: { client: CfClient; target: CfTargetInfo; index: FixtureIndex } | undefined =
    fixtureDir ? openFixtureBundle(fixtureDir) : undefined;
  let client = options.client ?? fixture?.client;
  let target = options.target ?? fixture?.target;
  const runner =
    options.runner ??
    (fixtureDir ? createFixtureRunner(fixtureDir) : (args: string[]) => cfCliRunner(args));
  const environment: CfEnvironment = options.env ?? 'dev';

  const ensureClient = async (): Promise<CfClient> => {
    if (!client) {
      client = createCfClient({ runner, onWarning: options.onWarning });
    }

    return client;
  };

  const ensureTarget = async (): Promise<CfTargetInfo> => {
    if (target) {
      return target;
    }

    const activeClient = await ensureClient();
    const preflight = await runPreflight({
      client: activeClient,
      runner,
      spaceName: options.space,
      homeDir: options.homeDir,
      now: options.now,
      requireTarget: false,
    });
    target = preflight.target;
    return target;
  };

  const appGuid = async (
    activeClient: CfClient,
    activeTarget: CfTargetInfo,
    name: string
  ): Promise<string> => (await resolveApp(activeClient, activeTarget, name, options.space)).guid;

  const command = async <T>(
    commandName: string,
    subject: string | undefined,
    collect: (
      activeClient: CfClient,
      activeTarget: CfTargetInfo
    ) => Promise<{
      data: T;
      findings: ReportFinding[];
    }>,
    requires = 'SpaceAuditor'
  ): Promise<Report<T>> => {
    const activeClient = await ensureClient();
    const activeTarget = await ensureTarget();

    try {
      const result = await collect(activeClient, activeTarget);
      return buildInspectReport({
        command: commandName,
        subject,
        target: activeTarget,
        data: result.data,
        findings: result.findings,
      });
    } catch (error) {
      if (isPermissionError(error)) {
        return buildInspectReport({
          command: commandName,
          subject,
          target: activeTarget,
          findings: [permissionFinding(error, requires)],
        });
      }

      throw error;
    }
  };

  return {
    target: async () => {
      const activeTarget = await ensureTarget();
      return buildInspectReport({
        command: 'cf target',
        subject: `${activeTarget.org ?? 'unknown'}/${activeTarget.space ?? 'unknown'}`,
        target: activeTarget,
        data: activeTarget,
        findings: analyzeTarget(activeTarget),
      });
    },
    whoami: async () => {
      const activeClient = await ensureClient();
      const activeTarget = await ensureTarget();
      const token = options.accessToken ?? readCfConfig({ homeDir: options.homeDir }).accessToken;
      const userId = options.userGuid ?? userIdFromToken(token);
      const userName = userNameFromToken(token);

      try {
        const summary = await collectRoles(activeClient, userId, userName);
        return buildInspectReport({
          command: 'cf whoami',
          subject: summary.user,
          target: activeTarget,
          data: summary,
          findings: analyzeRoles(summary),
        });
      } catch (error) {
        if (isPermissionError(error)) {
          return buildInspectReport({
            command: 'cf whoami',
            subject: userName ?? userId,
            target: activeTarget,
            findings: [permissionFinding(error, 'SpaceAuditor')],
          });
        }

        throw error;
      }
    },
    apps: () =>
      command('cf apps', undefined, async (activeClient, activeTarget) => {
        const data = await collectApps(activeClient, activeTarget, options.space);
        return { data, findings: analyzeApps(data, { env: environment }) };
      }),
    app: (name) =>
      command('cf app', name, async (activeClient, activeTarget) => {
        const data = await collectAppDetail(activeClient, activeTarget, name, options.space);
        return { data, findings: analyzeAppDetail(data, { env: environment }) };
      }),
    env: (name) =>
      command(
        'cf env',
        name,
        async (activeClient, activeTarget) => {
          const data = await collectEnv(activeClient, activeTarget, name, options.space);
          return { data, findings: analyzeEnv(data) };
        },
        'SpaceDeveloper'
      ),
    events: (name, opts) =>
      command('cf events', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectEvents(activeClient, guid, opts);
        return { data, findings: analyzeEvents(data, { now: options.now }) };
      }),
    logs: async (name, opts) => {
      const activeTarget = await ensureTarget();
      const commandName = 'cf logs';

      try {
        const data = collectLogs(runner, name, opts);
        return buildInspectReport({
          command: commandName,
          subject: name,
          target: activeTarget,
          data,
          findings: analyzeLogs(data, { app: name, now: options.now, env: environment }),
        });
      } catch (error) {
        return buildInspectReport({
          command: commandName,
          subject: name,
          target: activeTarget,
          findings: [
            isPermissionError(error)
              ? permissionFinding(error, 'SpaceDeveloper')
              : {
                  id: 'cf.logs.unavailable',
                  title: 'Recent logs are not available',
                  status: 'skip',
                  cause:
                    error instanceof Error
                      ? error.message
                      : 'The CF CLI could not return recent logs.',
                  requires: 'SpaceDeveloper',
                  docs: 'https://github.com/SanjayBabuSP/btp-health-check/blob/main/docs/05-reference/CF_ASSESSMENT.md#cf.logs.unavailable',
                },
          ],
        });
      }
    },
    services: () =>
      command('cf services', undefined, async (activeClient, activeTarget) => {
        const data = await collectServices(activeClient, activeTarget, options.space);
        return { data, findings: analyzeServices(data, { env: environment }) };
      }),
    service: (name) =>
      command('cf service', name, async (activeClient, activeTarget) => {
        const data = await collectService(activeClient, activeTarget, name, options.space);
        return { data, findings: analyzeService(data, { env: environment }) };
      }),
    serviceKeys: (name) =>
      command('cf service-keys', name, async (activeClient, activeTarget) => {
        const data = await collectService(activeClient, activeTarget, name, options.space);
        return {
          data,
          findings: analyzeService(data, { env: environment }).filter((finding) =>
            /keys?|unbound/i.test(finding.id)
          ),
        };
      }),
    routes: () =>
      command('cf routes', undefined, async (activeClient, activeTarget) => {
        const data = await collectRoutes(activeClient, activeTarget, options.space);
        return { data, findings: analyzeRoutes(data) };
      }),
    tasks: (name) =>
      command('cf tasks', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectTasks(activeClient, guid);
        return { data, findings: analyzeTasks(data) };
      }),
    builds: (name) =>
      command('cf builds', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectBuilds(activeClient, guid);
        return { data, findings: analyzeBuilds(data) };
      }),
    droplets: (name) =>
      command('cf droplets', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectDroplets(activeClient, guid);
        return { data, findings: analyzeDroplets(data) };
      }),
    packages: (name) =>
      command('cf packages', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectPackages(activeClient, guid);
        return { data, findings: analyzePackages(data) };
      }),
    revisions: (name) =>
      command('cf revisions', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectRevisions(activeClient, guid);
        return { data, findings: analyzeRevisions(data) };
      }),
    sidecars: (name) =>
      command('cf sidecars', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const app = await collectAppDetail(activeClient, activeTarget, name, options.space);
        const processMemory = app.processes
          .filter((process) => process.type === 'web')
          .reduce((total, process) => total + process.memoryInMb * process.instances, 0);
        const data = await collectSidecars(activeClient, guid);
        return { data, findings: analyzeSidecars(data, processMemory) };
      }),
    manifest: (name) =>
      command(
        'cf manifest',
        name,
        async (activeClient, activeTarget) => {
          const guid = await appGuid(activeClient, activeTarget, name);
          const data = await collectManifest(activeClient, guid);
          return { data, findings: analyzeManifest(data.secretNames) };
        },
        'SpaceDeveloper'
      ),
    healthCheck: (name) =>
      command('cf health-check', name, async (activeClient, activeTarget) => {
        const guid = await appGuid(activeClient, activeTarget, name);
        const data = await collectHealthChecks(activeClient, guid);
        return { data, findings: analyzeHealthChecks(data) };
      }),
    stacks: () =>
      command('cf stacks', undefined, async (activeClient) => {
        const data = await collectStacks(activeClient);
        return { data, findings: analyzeStacks(data) };
      }),
    buildpacks: (name) =>
      command('cf buildpacks', name, async (activeClient, activeTarget) => {
        const guid = name ? await appGuid(activeClient, activeTarget, name) : undefined;
        const data = await collectBuildpacks(activeClient, guid);
        return { data, findings: analyzeBuildpacks(data.buildpacks, data.pinned) };
      }),
    securityGroups: () =>
      command('cf security-groups', undefined, async (activeClient, activeTarget) => {
        const data = await collectSecurityGroups(activeClient, activeTarget, options.space);
        return { data, findings: analyzeSecurityGroups(data) };
      }),
    quota: () =>
      command('cf quota', undefined, async (activeClient, activeTarget) => {
        const data = await collectQuota(activeClient, activeTarget, options.space);
        return { data, findings: analyzeQuota(data) };
      }),
    marketplace: (offering) =>
      command('cf marketplace', offering, async (activeClient) => {
        const data = await collectMarketplace(activeClient, offering);
        return { data, findings: analyzeMarketplace(data, { offering, env: environment }) };
      }),
    get: (requestPath) =>
      command('cf get', requestPath, async (activeClient) => {
        const data = await collectGet(activeClient, requestPath);
        return { data, findings: analyzeGet(requestPath, data) };
      }),
    timeline: (name, opts) =>
      command('cf timeline', name, async (activeClient, activeTarget) => {
        const data = await buildTimeline(
          activeClient,
          activeTarget,
          name,
          runner,
          options,
          opts?.sinceHours
        );
        return { data, findings: data.findings };
      }),
    doctor: (name, opts) =>
      command('doctor', name, async (activeClient, activeTarget) => {
        const result = await buildDoctor(
          activeClient,
          activeTarget,
          name,
          runner,
          options,
          environment,
          opts?.sinceHours
        );
        return result;
      }),
  };
}

async function buildTimeline(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  runner: CfRunner,
  options: CfInspectorOptions,
  sinceHours = 24
): Promise<{ entries: TimelineEntry[]; sinceHours: number; findings: ReportFinding[] }> {
  const guid = (await resolveApp(client, target, name, options.space)).guid;
  const [evidence, events, builds, droplets, tasks] = await Promise.all([
    collectAppEvidence(client, target, name, { spaceName: options.space }),
    collectEvents(client, guid),
    collectBuilds(client, guid),
    collectDroplets(client, guid),
    collectTasks(client, guid),
  ]);
  let logs: CfLogLine[] = [];

  try {
    logs = collectLogs(runner, name);
  } catch {
    logs = [];
  }

  const timeline = createTimeline({
    now: options.now,
    sinceHours,
    events,
    builds,
    droplets,
    tasks,
    deployment: evidence.deployment,
    processes: Object.values(evidence.stats).flat(),
    logs,
  });

  return { entries: timeline.entries, sinceHours, findings: timeline.findings };
}

async function buildDoctor(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  runner: CfRunner,
  options: CfInspectorOptions,
  environment: CfEnvironment,
  sinceHours = 24
): Promise<{
  data: {
    rootCauseCandidates: RootCauseCandidate[];
    timeline: TimelineEntry[];
    memory?: MemoryAnalysis;
  };
  findings: ReportFinding[];
}> {
  const guid = (await resolveApp(client, target, name, options.space)).guid;
  const evidence = await collectAppEvidence(client, target, name, { spaceName: options.space });
  const [appReport, events, builds, droplets, tasks] = await Promise.all([
    assessApp(evidence, { env: environment, now: options.now }),
    collectEvents(client, guid),
    collectBuilds(client, guid),
    collectDroplets(client, guid),
    collectTasks(client, guid),
  ]);
  let logs: CfLogLine[] = [];

  try {
    logs = collectLogs(runner, name);
  } catch {
    logs = [];
  }

  const timeline = createTimeline({
    now: options.now,
    sinceHours,
    events,
    builds,
    droplets,
    tasks,
    deployment: evidence.deployment,
    processes: Object.values(evidence.stats).flat(),
    logs,
  });
  const web = evidence.processes.find((process) => process.type === 'web') ?? evidence.processes[0];
  const webDetail = web ? (evidence.processDetails[web.type] ?? web) : undefined;
  const nodeOptions =
    evidence.env.variables.NODE_OPTIONS ??
    evidence.env.runningSelected.NODE_OPTIONS ??
    evidence.env.stagingSelected.NODE_OPTIONS;
  const fromCommand = parseMaxOldSpaceSize(webDetail?.command);
  const heapLimit = fromCommand ?? parseMaxOldSpaceSize(nodeOptions);
  const logFindings = analyzeLogs(logs, { app: name, now: options.now, env: environment });
  const hasCrashEvidence =
    evidence.crashEvents.length > 0 || logFindings.some((finding) => /oom|crash/i.test(finding.id));
  const memory = hasCrashEvidence
    ? explainCfCrash({
        appName: name,
        events: evidence.crashEvents,
        logs: logs.map((line) => line.message).join('\n'),
        limitBytes: web ? web.memoryInMb * 1024 ** 2 : undefined,
        heapLimitMb: heapLimit,
        heapLimitSource:
          heapLimit === undefined
            ? undefined
            : fromCommand !== undefined
              ? 'process.command'
              : 'NODE_OPTIONS',
        processCommand: webDetail?.command,
        nodeOptions,
        usage: Object.values(evidence.stats)
          .flat()
          .map((entry) => ({
            state: entry.state,
            memBytes: entry.memBytes,
            memQuotaBytes: entry.memQuotaBytes,
            uptimeSeconds: entry.uptimeSeconds,
          })),
        now: options.now,
      })
    : undefined;
  const destinationFindings: ReportFinding[] = [];

  try {
    const destinations = await loadAppDestinations(client, target, name, {
      spaceName: options.space,
    });

    if (destinations && destinations.length > 0) {
      destinationFindings.push(
        finding('info', 'doctor.destinations', 'Destinations used by the app', {
          cause: `${destinations.length} destination(s) are visible to the app.`,
          evidence: {
            destinations: destinations.map((destination) => ({
              name: destination.name,
              proxyType: destination.proxyType,
            })),
          },
          next: ['btp-health-check destination <name> --app <app> --all'],
        })
      );
    }
  } catch {
    destinationFindings.push(
      finding('skip', 'doctor.destinations', 'Destination details are not readable', {
        cause: 'Destination binding details require a SpaceDeveloper.',
        requires: 'SpaceDeveloper',
      })
    );
  }

  const findings = dedupeFindings([
    ...fromCfAssessment(appReport).findings,
    ...logFindings,
    ...analyzeEvents(events, { now: options.now }),
    ...timeline.findings,
    ...analyzeBuilds(builds),
    ...analyzeTasks(tasks),
    ...analyzeDroplets(droplets),
    ...(memory ? fromMemoryAnalysis(memory).findings : []),
    ...destinationFindings,
  ]);
  const candidates = rankRootCauses(findings, timeline.entries, memory, options.now);
  const top = candidates[0];

  if (top) {
    findings.unshift(
      finding(
        top.score >= 100 ? 'fail' : 'warn',
        'doctor.root-cause',
        `Most likely: ${top.title}`,
        {
          cause: top.cause,
          fix: top.fix,
          confidence: top.confidence,
          evidence: {
            id: top.id,
            score: top.score,
            findingIds: top.findingIds,
          },
          next: ['btp-health-check doctor <app> --format llm'],
        }
      )
    );
  }

  return {
    data: {
      rootCauseCandidates: candidates.slice(0, 5),
      timeline: timeline.entries.slice(-100),
      memory,
    },
    findings,
  };
}

function dedupeFindings(findings: ReportFinding[]): ReportFinding[] {
  const seen = new Set<string>();

  return findings.filter((finding) => {
    if (seen.has(finding.id)) {
      return false;
    }

    seen.add(finding.id);
    return true;
  });
}

export type {
  CfAppDetail,
  CfAppSummary,
  CfBuildEvidence,
  CfBuildpackEvidence,
  CfDropletEvidence,
  CfEnvSummary,
  CfEventEvidence,
  CfHealthCheckProcess,
  CfLogLine,
  CfMarketplaceOffering,
  CfPackageEvidence,
  CfQuotaSummary,
  CfRevisionEvidence,
  CfRoleSummary,
  CfSecurityGroupEvidence,
  CfServiceDetail,
  CfServiceSummary,
  CfSidecarEvidence,
  CfSpaceRoute,
  CfStackEvidence,
  CfTaskEvidence,
};
