import { execFileSync } from 'node:child_process';
import type { CfBinding, CfDestination, CfProcess, CfSnapshot } from './types';
import { isRecord, redactSecret, isSecretName } from '../utils';

/** Runs one `cf` command and returns stdout. */
export type CfRunner = (args: string[]) => string;

/** Default runner backed by the Cloud Foundry CLI. */
export function cfCliRunner(args: string[]): string {
  return execFileSync('cf', args, {
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 10 * 1024 * 1024,
  });
}

export interface CollectOptions {
  destinations?: CfDestination[];
  collectedAt?: string;
  runner?: CfRunner;
}

/**
 * Collects a redacted CF snapshot through the v3 API using `cf curl`.
 * Secrets in user-provided environment variables are replaced with hashes.
 */
export function collectCfSnapshot(app: string, options: CollectOptions = {}): CfSnapshot {
  const runner = options.runner ?? cfCliRunner;
  const guid = runner(['app', app, '--guid']).trim().split(/\s+/).at(-1);

  if (!guid) {
    throw new Error(`Could not resolve the GUID of app "${app}".`);
  }

  const appDoc = getJson(runner, `/v3/apps/${guid}`);
  const spaceGuid = readRelationshipGuid(appDoc.relationships, 'space');
  const spaceDoc = spaceGuid
    ? tryJson(runner, `/v3/spaces/${spaceGuid}?include=organization`)
    : undefined;
  const envDoc = getJson(runner, `/v3/apps/${guid}/env`);
  const processDoc = getJson(runner, `/v3/apps/${guid}/processes`);
  const routeDoc = getJson(runner, `/v3/apps/${guid}/routes`);
  const bindingDoc = getJson(runner, `/v3/apps/${guid}/service_bindings`);
  const dropletDoc = tryJson(runner, `/v3/apps/${guid}/droplets?current=true`);

  return {
    schemaVersion: 1,
    app: readString(appDoc.name) ?? app,
    space: readString(spaceDoc?.name),
    org: readOrganizationName(spaceDoc),
    collectedAt: options.collectedAt ?? new Date().toISOString(),
    env: readEnvironment(envDoc),
    bindings: readBindings(runner, bindingDoc),
    routes: readRoutes(routeDoc),
    processes: readProcesses(processDoc),
    buildpacks: readBuildpacks(dropletDoc),
    stack: readStack(dropletDoc),
    destinations: options.destinations?.map(redactDestination),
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
    destinations: Array.isArray(value.destinations)
      ? value.destinations.filter(isRecord).map(readDestination)
      : undefined,
    metadata: isRecord(value.metadata) ? value.metadata : undefined,
  };
}

function readEnvironment(value: Record<string, unknown> | undefined): Record<string, string> {
  const variables = isRecord(value?.environment_variables) ? value.environment_variables : {};
  const env: Record<string, string> = {};

  for (const [key, entry] of Object.entries(variables)) {
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      const text = String(entry);
      env[key] = isSecretName(key) ? redactSecret(text) : text;
    }
  }

  return env;
}

function readBindings(runner: CfRunner, value: Record<string, unknown> | undefined): CfBinding[] {
  const resources = Array.isArray(value?.resources) ? value.resources.filter(isRecord) : [];

  return resources.map((resource) => {
    const name = readString(resource.name) ?? 'unnamed';
    const instanceGuid = readRelationshipGuid(resource.relationships, 'service_instance');
    const plan = instanceGuid ? readServicePlan(runner, instanceGuid) : undefined;

    return {
      name,
      type: readString(resource.type),
      plan,
    };
  });
}

function readServicePlan(runner: CfRunner, instanceGuid: string): string | undefined {
  const instance = tryJson(runner, `/v3/service_instances/${instanceGuid}?include=service_plan`);
  const included = instance?.included;

  if (isRecord(included)) {
    const plans = Array.isArray(included.service_plans)
      ? included.service_plans.filter(isRecord)
      : [];
    return plans.map((plan) => readString(plan.name)).find(Boolean);
  }

  return undefined;
}

function readRoutes(value: Record<string, unknown> | undefined): string[] {
  const resources = Array.isArray(value?.resources) ? value.resources.filter(isRecord) : [];

  return resources
    .map((route) => readString(route.url) ?? readString(route.path))
    .filter((value): value is string => Boolean(value))
    .sort();
}

function readProcesses(value: Record<string, unknown> | undefined): CfProcess[] {
  const resources = Array.isArray(value?.resources) ? value.resources.filter(isRecord) : [];

  return resources.map((process) => ({
    type: readString(process.type) ?? 'web',
    instances: Number(process.instances) || 0,
    memoryMb: Number(process.memory_in_mb) || 0,
    diskMb: Number(process.disk_in_mb) || 0,
    command: readString(process.command),
  }));
}

function readBuildpacks(value: Record<string, unknown> | undefined): string[] | undefined {
  const droplet = firstResource(value);

  if (!droplet || !Array.isArray(droplet.buildpacks)) {
    return undefined;
  }

  return droplet.buildpacks
    .filter(isRecord)
    .map((buildpack) => readString(buildpack.name) ?? readString(buildpack.buildpack_name))
    .filter((name): name is string => Boolean(name));
}

function readStack(value: Record<string, unknown> | undefined): string | undefined {
  return readString(firstResource(value)?.stack);
}

function firstResource(
  value: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const resources = Array.isArray(value?.resources) ? value.resources.filter(isRecord) : [];
  return resources[0];
}

function readOrganizationName(spaceDoc: Record<string, unknown> | undefined): string | undefined {
  const included = spaceDoc?.included;

  if (isRecord(included) && Array.isArray(included.organizations)) {
    return included.organizations
      .filter(isRecord)
      .map((org) => readString(org.name))
      .find(Boolean);
  }

  return undefined;
}

function readRelationshipGuid(relationships: unknown, name: string): string | undefined {
  if (!isRecord(relationships)) {
    return undefined;
  }

  const relationship = relationships[name];

  if (!isRecord(relationship) || !isRecord(relationship.data)) {
    return undefined;
  }

  return readString(relationship.data.guid);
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
  };
}

function readProcess(value: Record<string, unknown>): CfProcess {
  return {
    type: readString(value.type) ?? 'web',
    instances: Number(value.instances) || 0,
    memoryMb: Number(value.memoryMb) || 0,
    diskMb: Number(value.diskMb) || 0,
    command: readString(value.command),
  };
}

function readDestination(value: Record<string, unknown>): CfDestination {
  return {
    name: readString(value.name) ?? 'unnamed',
    properties: readStringRecord(value.properties),
  };
}

function readStringRecord(value: unknown, redact = false): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  const result: Record<string, string> = {};

  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      const text = String(entry);
      result[key] = redact || isSecretName(key) ? redactSecret(text) : text;
    }
  }

  return result;
}

function getJson(runner: CfRunner, path: string): Record<string, unknown> {
  const parsed = tryJson(runner, path);

  if (!parsed) {
    throw new Error(`cf curl ${path} did not return a JSON object.`);
  }

  return parsed;
}

function tryJson(runner: CfRunner, path: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(runner(['curl', path]));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
