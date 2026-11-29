import type { CfClient } from '../client';
import type {
  CfBuildEvidence,
  CfBuildpackEvidence,
  CfDropletEvidence,
  CfHealthCheckProcess,
  CfPackageEvidence,
  CfRevisionEvidence,
  CfSidecarEvidence,
  CfStackEvidence,
} from '../types';
import type { ReportFinding } from '../../report/types';
import { isSecretName, redactSecret } from '../../utils';
import { redactText } from '../redact';
import {
  finding,
  optionalGet,
  readBoolean,
  readNumber,
  readRecord,
  readRecords,
  readString,
} from './util';

/** Collects the latest builds for an app. */
export async function collectBuilds(
  client: CfClient,
  appGuid: string,
  limit = 20
): Promise<CfBuildEvidence[]> {
  const builds = await client.list<Record<string, unknown>>(
    `/v3/builds?app_guids=${appGuid}&order_by=-created_at&per_page=${limit}`
  );

  return builds.map((build) => {
    const lifecycle = readRecord(build, 'lifecycle');

    return {
      guid: readString(build, 'guid') ?? 'unknown',
      state: readString(build, 'state'),
      createdAt: readString(build, 'created_at'),
      error: readString(build, 'error'),
      lifecycle: readString(lifecycle, 'type'),
      stagingMemoryMb: readNumber(build, 'staging_memory_in_mb'),
      stagingDiskMb: readNumber(build, 'staging_disk_in_mb'),
    };
  });
}

/** Analyses builds for the first failed staging. */
export function analyzeBuilds(builds: CfBuildEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const latest = builds[0];

  if (latest?.state === 'FAILED') {
    findings.push(
      finding('fail', 'cf.builds.failed', 'Latest build failed', {
        cause: latest.error
          ? `The latest build failed: ${latest.error}`
          : 'The latest build failed without an error message.',
        fix: 'Read the staging logs and fix the buildpack, dependency or memory/disk limit.',
        evidence: {
          guid: latest.guid,
          state: latest.state,
          error: latest.error,
          stagingMemoryMb: latest.stagingMemoryMb,
          stagingDiskMb: latest.stagingDiskMb,
        },
        next: ['btp-health-check cf packages <app>', 'btp-health-check cf logs <app> --errors'],
      })
    );
  } else if (latest && /STAGING|PENDING/i.test(latest.state ?? '')) {
    findings.push(
      finding('info', 'cf.builds.in-progress', 'Build in progress', {
        cause: `The latest build is ${latest.state}.`,
        fix: 'Wait for staging to finish before diagnosing the app.',
        evidence: { state: latest.state },
      })
    );
  } else if (builds.length === 0) {
    findings.push(
      finding('info', 'cf.builds.empty', 'No builds', {
        cause: 'No build records were returned for the app.',
      })
    );
  }

  const failed = builds.filter((build) => build.state === 'FAILED');

  if (failed.length > 1) {
    findings.push(
      finding('warn', 'cf.builds.repeated-failures', 'Repeated build failures', {
        cause: `${failed.length} builds failed in the returned window.`,
        fix: 'The same staging problem is likely repeating. Fix it before pushing again.',
        evidence: { builds: failed.map((build) => build.guid) },
      })
    );
  }

  return findings;
}

/** Collects packages for an app. */
export async function collectPackages(
  client: CfClient,
  appGuid: string
): Promise<CfPackageEvidence[]> {
  const packages = await client.list<Record<string, unknown>>(
    `/v3/apps/${appGuid}/packages?order_by=-created_at`
  );

  return packages.map((entry) => ({
    guid: readString(entry, 'guid') ?? 'unknown',
    state: readString(entry, 'state'),
    type: readString(entry, 'type'),
    createdAt: readString(entry, 'created_at'),
  }));
}

/** Analyses packages for FAILED or EXPIRED uploads. */
export function analyzePackages(packages: CfPackageEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const failed = packages.filter((entry) => entry.state === 'FAILED' || entry.state === 'EXPIRED');

  if (failed.length > 0) {
    findings.push(
      finding('warn', 'cf.packages.failed', 'Failed or expired packages', {
        cause: `${failed.length} package(s) are FAILED or EXPIRED.`,
        fix: 'Push the app again and check the package upload or staging logs.',
        evidence: {
          packages: failed.map((entry) => ({ guid: entry.guid, state: entry.state })),
        },
        next: ['btp-health-check cf builds <app>'],
      })
    );
  }

  if (packages.length === 0) {
    findings.push(
      finding('info', 'cf.packages.empty', 'No packages', {
        cause: 'No packages were returned for the app.',
      })
    );
  }

  return findings;
}

/** Collects droplet history for an app. */
export async function collectDroplets(
  client: CfClient,
  appGuid: string
): Promise<CfDropletEvidence[]> {
  const droplets = await client.list<Record<string, unknown>>(
    `/v3/apps/${appGuid}/droplets?order_by=-created_at`
  );

  return droplets.map(readDroplet);
}

/** Analyses droplet history for stack or buildpack changes. */
export function analyzeDroplets(droplets: CfDropletEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const [latest, previous] = droplets;

  if (latest && previous) {
    const latestBuildpacks = latest.buildpacks
      .map((entry) => entry.name)
      .filter(Boolean)
      .join(', ');
    const previousBuildpacks = previous.buildpacks
      .map((entry) => entry.name)
      .filter(Boolean)
      .join(', ');

    if (latest.stack !== previous.stack || latestBuildpacks !== previousBuildpacks) {
      findings.push(
        finding('info', 'cf.droplets.changed', 'Droplet stack or buildpack changed', {
          cause: 'The latest droplet differs from the previous droplet.',
          fix: 'Confirm the change was intended before blaming the app for new failures.',
          evidence: {
            previous: { stack: previous.stack, buildpacks: previousBuildpacks },
            latest: { stack: latest.stack, buildpacks: latestBuildpacks },
          },
        })
      );
    }
  }

  const latestStack = latest?.stack;

  if (latestStack !== undefined && !/^cflinuxfs4$/.test(latestStack)) {
    findings.push(
      finding(latestStack === 'cflinuxfs3' ? 'fail' : 'info', 'app.stack', 'Droplet stack', {
        cause:
          latestStack === 'cflinuxfs3'
            ? 'The app runs on the deprecated cflinuxfs3 stack.'
            : `The current droplet stack is ${latestStack}.`,
        fix: latestStack === 'cflinuxfs3' ? 'Restage on cflinuxfs4.' : undefined,
        evidence: { stack: latestStack },
        next: ['btp-health-check cf stacks'],
      })
    );
  }

  if (droplets.length === 0) {
    findings.push(
      finding('info', 'cf.droplets.empty', 'No droplets', {
        cause: 'No droplets were returned for the app.',
      })
    );
  }

  return findings;
}

/** Collects revision history and marks the deployed revision. */
export async function collectRevisions(
  client: CfClient,
  appGuid: string
): Promise<CfRevisionEvidence[]> {
  const revisions = await client.list<Record<string, unknown>>(
    `/v3/apps/${appGuid}/revisions?per_page=100`
  );
  const deployed = await optionalGet(
    (path) => client.get<Record<string, unknown>>(path),
    `/v3/apps/${appGuid}/revisions/deployed`
  );
  const deployedGuid = deployed ? readString(deployed, 'guid') : undefined;

  return revisions
    .map((revision) => ({
      guid: readString(revision, 'guid') ?? 'unknown',
      version: readNumber(revision, 'version'),
      description: readString(revision, 'description'),
      createdAt: readString(revision, 'created_at'),
      deployed: deployedGuid !== undefined && readString(revision, 'guid') === deployedGuid,
    }))
    .sort((left, right) => (right.version ?? 0) - (left.version ?? 0));
}

/** Analyses revision history for a change close to the latest revision. */
export function analyzeRevisions(revisions: CfRevisionEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const deployed = revisions.find((revision) => revision.deployed);

  if (deployed) {
    findings.push(
      finding('info', 'cf.revisions.deployed', 'Deployed revision', {
        cause: `Revision ${deployed.version ?? deployed.guid} is deployed.`,
        evidence: { guid: deployed.guid, version: deployed.version, createdAt: deployed.createdAt },
      })
    );
  }

  const latest = revisions[0];

  if (latest) {
    const ageMs = latest.createdAt ? Date.now() - new Date(latest.createdAt).getTime() : undefined;

    if (ageMs !== undefined && ageMs >= 0 && ageMs <= 30 * 60000) {
      findings.push(
        finding('info', 'cf.revisions.recent', 'Recent revision', {
          cause: 'A new revision was created in the last 30 minutes.',
          fix: 'Correlate the revision change with the failure window.',
          evidence: { guid: latest.guid, version: latest.version, createdAt: latest.createdAt },
          next: ['btp-health-check cf timeline <app>'],
        })
      );
    }
  }

  if (revisions.length === 0) {
    findings.push(
      finding('info', 'cf.revisions.empty', 'No revisions', {
        cause: 'Revisions may be disabled for this app.',
      })
    );
  }

  return findings;
}

/** Collects sidecars for an app. */
export async function collectSidecars(
  client: CfClient,
  appGuid: string
): Promise<CfSidecarEvidence[]> {
  const sidecars = await client.list<Record<string, unknown>>(`/v3/apps/${appGuid}/sidecars`);

  return sidecars.map((sidecar) => {
    const command = readString(sidecar, 'command');

    return {
      name: readString(sidecar, 'name') ?? 'unnamed',
      command: command ? redactText(command) : undefined,
      memoryInMb: readNumber(sidecar, 'memory_in_mb'),
      processTypes: Array.isArray(sidecar.process_types) ? sidecar.process_types.map(String) : [],
    };
  });
}

/** Analyses sidecar memory against the app's process quota. */
export function analyzeSidecars(
  sidecars: CfSidecarEvidence[],
  processMemoryMb?: number
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const total = sidecars.reduce((sum, sidecar) => sum + (sidecar.memoryInMb ?? 0), 0);

  if (sidecars.length === 0) {
    findings.push(
      finding('info', 'cf.sidecars.empty', 'No sidecars', {
        cause: 'No sidecars are attached to the app.',
      })
    );
    return findings;
  }

  findings.push(
    finding(
      processMemoryMb !== undefined && total >= processMemoryMb * 0.5 ? 'warn' : 'info',
      'cf.sidecars.memory',
      'Sidecar memory counts against the container quota',
      {
        cause: `${sidecars.length} sidecar(s) use ${total} MB in total.`,
        fix: 'Include sidecar memory when sizing the app and the space quota.',
        evidence: {
          sidecars: sidecars.map((sidecar) => ({
            name: sidecar.name,
            memoryInMb: sidecar.memoryInMb,
          })),
          totalMemoryMb: total,
          processMemoryMb,
        },
      }
    )
  );

  return findings;
}

/** Collects health-check configuration for every process. */
export async function collectHealthChecks(
  client: CfClient,
  appGuid: string
): Promise<CfHealthCheckProcess[]> {
  const processes = await client.list<Record<string, unknown>>(`/v3/apps/${appGuid}/processes`);
  const result: CfHealthCheckProcess[] = [];

  for (const process of processes) {
    const type = readString(process, 'type') ?? 'web';
    const detail = await optionalGet(
      (path) => client.get<Record<string, unknown>>(path),
      `/v3/apps/${appGuid}/processes/${encodeURIComponent(type)}`
    );
    result.push({
      type,
      healthCheck: readHealthCheck(detail?.health_check),
      readinessHealthCheck: readHealthCheck(detail?.readiness_health_check),
    });
  }

  return result;
}

/** Analyses health-check configuration. */
export function analyzeHealthChecks(processes: CfHealthCheckProcess[]): ReportFinding[] {
  const findings: ReportFinding[] = [];

  for (const process of processes) {
    if (!process.healthCheck?.type) {
      findings.push(
        finding('info', 'app.health-check', 'No health check', {
          cause: `No health check was returned for the ${process.type} process.`,
          fix: 'Use an http health check with the CAP /health endpoint.',
          evidence: { process: process.type },
        })
      );
      continue;
    }

    if (process.healthCheck.type === 'process') {
      findings.push(
        finding('warn', 'app.health-check', 'Process health check in use', {
          cause: `The ${process.type} process uses a process health check.`,
          fix: 'Use an http health check so CF detects a wedged event loop.',
          evidence: { process: process.type, timeouts: process.healthCheck },
        })
      );
    } else if ((process.healthCheck.invocationTimeout ?? process.healthCheck.timeout ?? 0) > 60) {
      findings.push(
        finding('info', 'app.health-check', 'Long health-check timeout', {
          cause: 'The health-check timeout is longer than 60 seconds.',
          fix: 'Use a short timeout with the CAP /health endpoint.',
          evidence: { process: process.type, healthCheck: process.healthCheck },
        })
      );
    }

    if (!process.readinessHealthCheck?.type && process.healthCheck?.type) {
      findings.push(
        finding('info', 'app.readiness', 'No readiness health check', {
          cause: `The ${process.type} process has no readiness health check.`,
          fix: 'Add a readiness check if instances take time to warm up.',
          evidence: { process: process.type },
        })
      );
    }
  }

  if (processes.length === 0) {
    findings.push(
      finding('info', 'cf.health-checks.empty', 'No processes', {
        cause: 'No processes were returned for the app.',
      })
    );
  }

  return findings;
}

/** Collects the global stack list. */
export async function collectStacks(client: CfClient): Promise<CfStackEvidence[]> {
  const stacks = await client.list<Record<string, unknown>>('/v3/stacks?per_page=5000');
  return stacks
    .map((stack) => ({
      guid: readString(stack, 'guid'),
      name: readString(stack, 'name') ?? 'unnamed',
      description: readString(stack, 'description'),
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** Analyses available stacks for deprecated entries. */
export function analyzeStacks(stacks: CfStackEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const deprecated = stacks.filter((stack) => stack.name === 'cflinuxfs3');

  if (deprecated.length > 0) {
    findings.push(
      finding('info', 'cf.stacks.deprecated', 'Deprecated stack is available', {
        cause: 'cflinuxfs3 is still listed by the platform but is deprecated.',
        fix: 'Use cflinuxfs4 for new and restaged apps.',
        evidence: { stacks: deprecated.map((stack) => stack.name) },
      })
    );
  }

  if (stacks.length === 0) {
    findings.push(
      finding('info', 'cf.stacks.empty', 'No stacks returned', {
        cause: 'The platform returned no stacks.',
      })
    );
  }

  return findings;
}

/** Collects the global buildpack list and optional app-pinned buildpacks. */
export async function collectBuildpacks(
  client: CfClient,
  appGuid?: string
): Promise<{ buildpacks: CfBuildpackEvidence[]; pinned: string[] }> {
  const buildpacks = await client.list<Record<string, unknown>>('/v3/buildpacks?per_page=5000');
  let pinned: string[] = [];

  if (appGuid) {
    const droplet = await optionalGet(
      (path) => client.get<Record<string, unknown>>(path),
      `/v3/apps/${appGuid}/droplets/current`
    );
    pinned = readRecords(droplet?.buildpacks)
      .map((entry) => readString(entry, 'name') ?? readString(entry, 'buildpack_name'))
      .filter((value): value is string => Boolean(value));
  }

  return {
    buildpacks: buildpacks
      .map((buildpack) => ({
        guid: readString(buildpack, 'guid'),
        name: readString(buildpack, 'name') ?? 'unnamed',
        filename: readString(buildpack, 'filename'),
        enabled: readBoolean(buildpack, 'enabled'),
        locked: readBoolean(buildpack, 'locked'),
      }))
      .sort((left, right) => left.name.localeCompare(right.name)),
    pinned,
  };
}

/** Analyses buildpacks for disabled/locked pins. */
export function analyzeBuildpacks(
  buildpacks: CfBuildpackEvidence[],
  pinned: string[] = []
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const used = buildpacks.filter((buildpack) => pinned.includes(buildpack.name));
  const broken = used.filter(
    (buildpack) => buildpack.enabled === false || buildpack.locked === true
  );

  if (broken.length > 0) {
    findings.push(
      finding('warn', 'cf.buildpacks.disabled', 'App uses a disabled or locked buildpack', {
        cause: `${broken.length} pinned buildpack(s) are disabled or locked: ${broken
          .map((buildpack) => buildpack.name)
          .join(', ')}.`,
        fix: 'Switch to an enabled, unlocked buildpack version and restage.',
        evidence: { buildpacks: broken.map((buildpack) => buildpack.name) },
        next: ['btp-health-check cf builds <app>'],
      })
    );
  }

  if (buildpacks.length === 0) {
    findings.push(
      finding('info', 'cf.buildpacks.empty', 'No buildpacks returned', {
        cause: 'The platform returned no buildpacks.',
      })
    );
  }

  return findings;
}

/** Reads and redacts an app manifest. */
export async function collectManifest(
  client: CfClient,
  appGuid: string
): Promise<{ manifest: string; secretNames: string[] }> {
  const raw = await client.getText(`/v3/apps/${appGuid}/manifest`);
  return redactManifest(raw);
}

/** Redacts secret values in manifest text and records their names. */
export function redactManifest(raw: string): { manifest: string; secretNames: string[] } {
  const secretNames = new Set<string>();
  let pendingName: string | undefined;
  const lines = raw.split(/\r?\n/).map((line) => {
    const nameMatch = line.match(/^\s*-\s*name:\s*([A-Za-z0-9_.-]+)\s*$/);

    if (nameMatch?.[1]) {
      pendingName = nameMatch[1];

      if (isSecretName(pendingName)) {
        secretNames.add(pendingName);
      }
    }

    const entry = line.match(/^(\s*(?:-\s*)?)([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);

    if (entry?.[2] && entry[3]) {
      const key = entry[2];
      const secretName =
        /^value$/i.test(key) && pendingName && isSecretName(pendingName)
          ? pendingName
          : isSecretName(key)
            ? key
            : undefined;

      if (secretName) {
        secretNames.add(secretName);
        return `${entry[1]}${key}: ${redactSecret(entry[3])}`;
      }
    }

    return redactText(line);
  });

  return { manifest: lines.join('\n'), secretNames: [...secretNames].sort() };
}

/** Analyses a manifest for plaintext secret names. */
export function analyzeManifest(secretNames: string[]): ReportFinding[] {
  if (secretNames.length === 0) {
    return [
      finding('pass', 'cf.manifest.secrets', 'No plaintext secrets in the manifest', {
        cause: 'No secret-looking environment variable names were found.',
      }),
    ];
  }

  return [
    finding('warn', 'cf.manifest.secrets', 'Plaintext secrets in the manifest', {
      cause: `Secret-looking environment variable name(s): ${secretNames.join(', ')}. Values are redacted.`,
      fix: 'Move secrets to a service binding or the credential store and remove them from the manifest.',
      evidence: { names: secretNames },
      next: ['btp-health-check cf env <app>'],
    }),
  ];
}

function readDroplet(value: Record<string, unknown>): CfDropletEvidence {
  const buildpacks = readRecords(value.buildpacks);

  return {
    guid: readString(value, 'guid'),
    stack: readString(value, 'stack'),
    createdAt: readString(value, 'created_at'),
    buildpacks: buildpacks.map((buildpack) => ({
      name: readString(buildpack, 'name') ?? readString(buildpack, 'buildpack_name'),
      version: readString(buildpack, 'version'),
      detectOutput: readString(buildpack, 'detect_output'),
    })),
  };
}

function readHealthCheck(value: unknown): CfHealthCheckProcess['healthCheck'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const data = readRecord(record, 'data');

  return {
    type: readString(record, 'type'),
    endpoint: readString(data, 'endpoint'),
    timeout: readNumber(data, 'timeout'),
    invocationTimeout: readNumber(data, 'invocation_timeout'),
    interval: readNumber(data, 'interval'),
  };
}
