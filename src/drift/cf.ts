import { createCfClient, cfCliRunner, type CfClient, type CfRunner } from '../cf/client';
import { collectAppEvidence } from '../cf/evidence';
import { detectNodeMajor } from '../cf/node-eol';
import { runPreflight } from '../cf/preflight';
import { redactText } from '../cf/redact';
import type { CfTargetInfo } from '../cf/types';
import type {
  CfBinding,
  CfDestination,
  CfHealthCheckSnapshot,
  CfProcess,
  CfSnapshot,
} from './types';
import { isSecretName, isRecord, redactSecret } from '../utils';

export { cfCliRunner };
export type { CfRunner };

export interface CollectOptions {
  destinations?: CfDestination[];
  collectedAt?: string;
  runner?: CfRunner;
  client?: CfClient;
  target?: CfTargetInfo;
  spaceName?: string;
  onWarning?: (message: string) => void;
}

/**
 * Collects a redacted CF snapshot through the v3 API using `cf curl`.
 * Secrets in user-provided environment variables are replaced with hashes.
 */
export async function collectCfSnapshot(
  app: string,
  options: CollectOptions = {}
): Promise<CfSnapshot> {
  const runner = options.runner ?? cfCliRunner;
  const client = options.client ?? createCfClient({ runner, onWarning: options.onWarning });
  const target =
    options.target ??
    (
      await runPreflight({
        client,
        runner,
        spaceName: options.spaceName,
        requireTarget: true,
      })
    ).target;
  const evidence = await collectAppEvidence(client, target, app, {
    spaceName: options.spaceName,
  });
  const nodeVersion = detectNodeMajor({
    variables: evidence.env.variables,
    staging: evidence.env.stagingSelected,
    running: evidence.env.runningSelected,
    droplet: evidence.droplet,
  });
  const healthChecks: Record<string, CfHealthCheckSnapshot> = {};

  for (const process of evidence.processes) {
    if (process.healthCheck) {
      healthChecks[process.type] = process.healthCheck;
    }
  }

  return {
    schemaVersion: 1,
    app: evidence.app.name,
    space: target.space,
    org: target.org,
    collectedAt: options.collectedAt ?? new Date().toISOString(),
    env: redactEnvironment({
      ...evidence.env.stagingSelected,
      ...evidence.env.runningSelected,
      ...evidence.env.variables,
    }),
    bindings: evidence.bindings.map(readBindingFromEvidence),
    routes: evidence.routes.map((route) => route.url).sort(),
    processes: evidence.processes.map(readProcessFromEvidence),
    buildpacks: evidence.droplet?.buildpacks
      .map((buildpack) => buildpack.name)
      .filter((name): name is string => Boolean(name)),
    stack: evidence.droplet?.stack,
    appState: evidence.app.state,
    sshEnabled: evidence.sshEnabled,
    nodeEnv:
      evidence.env.variables.NODE_ENV ??
      evidence.env.runningSelected.NODE_ENV ??
      evidence.env.stagingSelected.NODE_ENV,
    nodeOptions: redactOptional(
      evidence.env.variables.NODE_OPTIONS ??
        evidence.env.runningSelected.NODE_OPTIONS ??
        evidence.env.stagingSelected.NODE_OPTIONS
    ),
    healthChecks,
    envGroups: {
      running: evidence.envGroups.running?.names,
      staging: evidence.envGroups.staging?.names,
    },
    nodeVersion: {
      major: nodeVersion.major,
      source: nodeVersion.source,
      raw: nodeVersion.raw,
    },
    destinations: options.destinations?.map(redactDestination),
    metadata: {
      target: {
        apiUrl: target.apiUrl === undefined ? undefined : redactText(target.apiUrl),
        org: target.org,
        space: target.space,
      },
    },
  };
}

/** Validates and normalizes a snapshot read from disk. */
export function normalizeSnapshot(value: unknown): CfSnapshot {
  if (!isRecord(value)) {
    throw new Error('A CF snapshot must be an object.');
  }

  const app = readString(value.app);

  if (!app) {
    throw new Error('A CF snapshot must have an "app" field.');
  }

  return {
    schemaVersion: 1,
    app,
    space: readString(value.space),
    org: readString(value.org),
    collectedAt: readString(value.collectedAt),
    env: readStringRecord(value.env),
    bindings: Array.isArray(value.bindings) ? value.bindings.filter(isRecord).map(readBinding) : [],
    routes: Array.isArray(value.routes) ? value.routes.map(String).sort() : [],
    processes: Array.isArray(value.processes)
      ? value.processes.filter(isRecord).map(readProcess)
      : [],
    buildpacks: Array.isArray(value.buildpacks) ? value.buildpacks.map(String) : undefined,
    stack: readString(value.stack),
    appState: readString(value.appState),
    sshEnabled: typeof value.sshEnabled === 'boolean' ? value.sshEnabled : undefined,
    nodeEnv: readString(value.nodeEnv),
    nodeOptions: readString(value.nodeOptions),
    healthChecks: readHealthChecks(value.healthChecks),
    envGroups: readEnvGroups(value.envGroups),
    nodeVersion: readNodeVersion(value.nodeVersion),
    destinations: Array.isArray(value.destinations)
      ? value.destinations.filter(isRecord).map(readDestination)
      : undefined,
    metadata: isRecord(value.metadata) ? value.metadata : undefined,
  };
}

function redactOptional(value: string | undefined): string | undefined {
  return value === undefined ? undefined : redactText(value);
}

function redactEnvironment(value: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    env[key] = isSecretName(key) ? redactSecret(entry) : redactText(entry);
  }

  return env;
}

function readBindingFromEvidence(binding: {
  name: string;
  type?: string;
  serviceInstanceName?: string;
  planName?: string;
  tags: string[];
}): CfBinding {
  return {
    name: binding.name,
    type: binding.type,
    service: binding.serviceInstanceName,
    plan: binding.planName,
    tags: binding.tags.length > 0 ? binding.tags.sort() : undefined,
  };
}

function readProcessFromEvidence(process: {
  type: string;
  instances: number;
  memoryInMb: number;
  diskInMb: number;
  command?: string;
  healthCheck?: CfHealthCheckSnapshot;
}): CfProcess {
  return {
    type: process.type,
    instances: process.instances,
    memoryMb: process.memoryInMb,
    diskMb: process.diskInMb,
    command: process.command,
    healthCheck: process.healthCheck,
  };
}

function readHealthChecks(value: unknown): Record<string, CfHealthCheckSnapshot> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const result: Record<string, CfHealthCheckSnapshot> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (isRecord(entry)) {
      result[key] = readHealthCheck(entry);
    }
  }

  return result;
}

function readHealthCheck(value: Record<string, unknown>): CfHealthCheckSnapshot {
  return {
    type: readString(value.type),
    endpoint: readString(value.endpoint),
    timeout: readNumber(value.timeout),
    invocationTimeout: readNumber(value.invocationTimeout),
  };
}

function readEnvGroups(value: unknown): { running?: string[]; staging?: string[] } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  return {
    running: Array.isArray(value.running) ? value.running.map(String).sort() : undefined,
    staging: Array.isArray(value.staging) ? value.staging.map(String).sort() : undefined,
  };
}

function readNodeVersion(
  value: unknown
): { major?: number; source?: string; raw?: string } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  return {
    major: readNumber(value.major),
    source: readString(value.source),
    raw: readString(value.raw),
  };
}

function redactDestination(destination: CfDestination): CfDestination {
  return {
    name: destination.name,
    properties: Object.fromEntries(
      Object.entries(destination.properties).map(([key, value]) => [
        key,
        isSecretName(key) ? redactSecret(value) : value,
      ])
    ),
  };
}

function readBinding(value: Record<string, unknown>): CfBinding {
  return {
    name: readString(value.name) ?? 'unnamed',
    type: readString(value.type),
    service: readString(value.service),
    plan: readString(value.plan),
    tags: Array.isArray(value.tags) ? value.tags.map(String).sort() : undefined,
  };
}

function readProcess(value: Record<string, unknown>): CfProcess {
  return {
    type: readString(value.type) ?? 'web',
    instances: Number(value.instances) || 0,
    memoryMb: Number(value.memoryMb) || 0,
    diskMb: Number(value.diskMb) || 0,
    command: readString(value.command),
    healthCheck: isRecord(value.healthCheck) ? readHealthCheck(value.healthCheck) : undefined,
  };
}

function readDestination(value: Record<string, unknown>): CfDestination {
  return {
    name: readString(value.name) ?? 'unnamed',
    properties: readStringRecord(value.properties),
  };
}

function readStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      const text = String(entry);
      result[key] = isSecretName(key) ? redactSecret(text) : text;
    }
  }

  return result;
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
