import { assertValidResourceName } from './allowlist';
import { CfApiError, type CfClient } from './client';
import type {
  CfAppEvidence,
  CfAppResource,
  CfBuildEvidence,
  CfEventEvidence,
  CfSecurityGroupEvidence,
  CfSidecarEvidence,
  CfTaskEvidence,
  CfBindingResource,
  CfCrashEvent,
  CfDeploymentEvidence,
  CfDropletEvidence,
  CfEnvEvidence,
  CfEnvironmentVariableGroup,
  CfEvidenceOptions,
  CfHealthCheck,
  CfProcessResource,
  CfProcessStats,
  CfQuotaEvidence,
  CfRouteResource,
  CfServiceInstanceResource,
  CfSpaceEvidence,
  CfSpaceRoute,
  CfTargetInfo,
} from './types';
import { isRecord, redactDeep, redactText } from '../utils';

const SELECTED_ENV_KEYS = new Set([
  'NODE_OPTIONS',
  'NODE_ENV',
  'NODE_VERSION',
  'NODEJS_VERSION',
  'NODE_MAJOR_VERSION',
]);

/** Resolves the single app with this name inside the targeted space. */
export async function resolveApp(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  spaceName?: string
): Promise<CfAppResource> {
  assertValidResourceName(name, 'app name');

  if (spaceName !== undefined) {
    assertValidResourceName(spaceName, 'space name');
  }

  const spaceGuid =
    spaceName && spaceName !== target.space
      ? await resolveSpaceGuidByName(client, spaceName, target.organizationGuid)
      : target.spaceGuid;
  const query = new URLSearchParams({ names: name, per_page: '2' });

  if (spaceGuid) {
    query.set('space_guids', spaceGuid);
  }

  const apps = await client.list<Record<string, unknown>>(`/v3/apps?${query.toString()}`);

  if (apps.length === 0) {
    throw new Error(
      `App "${name}" was not found${target.space ? ` in space "${target.space}"` : ''}. ` +
        'Check the name and run `cf target`.'
    );
  }

  if (apps.length > 1) {
    throw new Error(
      `Multiple apps named "${name}" are visible. Target one space with ` +
        '`cf target -s <space>` or pass `--space <space>`.'
    );
  }

  return readAppResource(apps[0]!);
}

/** Resolves a space GUID by name, optionally scoped to an organization. */
export async function resolveSpaceGuidByName(
  client: CfClient,
  spaceName: string,
  organizationGuid?: string
): Promise<string | undefined> {
  assertValidResourceName(spaceName, 'space name');
  const query = new URLSearchParams({ names: spaceName, per_page: '2' });

  if (organizationGuid) {
    query.set('organization_guids', organizationGuid);
  }

  const spaces = await client.list<Record<string, unknown>>(`/v3/spaces?${query.toString()}`);
  const guid = spaces[0]?.guid;
  return typeof guid === 'string' ? guid : undefined;
}

/** Collects all evidence needed by the `app` assessment. */
export async function collectAppEvidence(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  options: CfEvidenceOptions = {}
): Promise<CfAppEvidence> {
  const app = await resolveApp(client, target, name, options.spaceName);
  const guid = app.guid;
  const [
    env,
    processes,
    routes,
    bindingState,
    ssh,
    droplet,
    crashEvents,
    deployment,
    envGroups,
    builds,
    tasks,
    sidecars,
    auditEvents,
  ] = await Promise.all([
    readEnv(client, guid),
    client.list<Record<string, unknown>>(`/v3/apps/${guid}/processes`),
    client.list<Record<string, unknown>>(`/v3/apps/${guid}/routes`),
    safeBindingRefs(client, `/v3/service_credential_bindings?app_guids=${guid}&per_page=5000`),
    optionalGet(client, `/v3/apps/${guid}/ssh_enabled`),
    optionalGet(client, `/v3/apps/${guid}/droplets/current`),
    readCrashEvents(client, guid),
    readDeployment(client, guid),
    readEnvGroups(client),
    readBuilds(client, guid),
    readTasks(client, guid),
    readSidecars(client, guid),
    readAllAuditEvents(client, guid),
  ]);
  const bindingRefs = bindingState.bindings;
  const parsedProcesses = processes.map((process) => readProcess(process, app.guid));
  const processDetails: Record<string, CfProcessResource> = {};
  const stats: Record<string, CfProcessStats[]> = {};

  await Promise.all(
    parsedProcesses.map(async (process) => {
      processDetails[process.type] = await readProcessDetail(client, guid, process);
      stats[process.type] = await readProcessStats(client, process.guid);
    })
  );

  const serviceInstances = await readServiceInstances(
    client,
    bindingRefs.map((binding) => binding.serviceInstanceGuid).filter(isString)
  );

  return {
    target,
    app,
    env,
    processes: parsedProcesses,
    processDetails,
    stats,
    routes: routes.map(readRoute),
    bindings: enrichBindings(bindingRefs, serviceInstances),
    bindingsAvailable: bindingState.available,
    serviceInstances,
    sshEnabled: readBoolean(ssh, 'enabled'),
    sshReason: readString(ssh, 'reason'),
    droplet: readDroplet(droplet),
    crashEvents,
    deployment,
    envGroups,
    builds,
    tasks,
    sidecars,
    auditEvents,
  };
}

/** Collects all evidence needed by the `space` assessment. */
export async function collectSpaceEvidence(
  client: CfClient,
  target: CfTargetInfo,
  options: CfEvidenceOptions = {}
): Promise<CfSpaceEvidence> {
  const spaceGuid =
    target.spaceGuid ??
    (target.space
      ? await resolveSpaceGuidByName(client, target.space, target.organizationGuid)
      : undefined);

  if (!spaceGuid) {
    throw new Error('No space is targeted. Run `cf target -s <space>` or pass `--space <name>`.');
  }

  const spaceDoc = await client.get<Record<string, unknown>>(`/v3/spaces/${spaceGuid}`);
  const spaceName = readString(spaceDoc, 'name') ?? target.space ?? spaceGuid;
  const organizationGuid =
    target.organizationGuid ?? readRelationshipGuid(spaceDoc, 'organization');
  const [apps, processes, serviceInstances, routes, securityGroups] = await Promise.all([
    client.list<Record<string, unknown>>(`/v3/apps?space_guids=${spaceGuid}&per_page=5000`),
    client.list<Record<string, unknown>>(`/v3/processes?space_guids=${spaceGuid}&per_page=5000`),
    readServiceInstancesForSpace(client, spaceGuid),
    client.list<Record<string, unknown>>(`/v3/routes?space_guids=${spaceGuid}&per_page=5000`),
    readSecurityGroups(client, spaceGuid),
  ]);
  const parsedApps = apps.map(readAppResource);
  let bindingRefs: CfBindingResource[] = [];
  let bindingsAvailable = true;

  try {
    bindingRefs = await readBindingRefs(
      client,
      `/v3/service_credential_bindings?service_instance_guids=${serviceInstances
        .map((instance) => instance.guid)
        .join(',')}&per_page=5000`
    );
  } catch (error) {
    if (error instanceof CfApiError) {
      bindingsAvailable = false;
    } else {
      throw error;
    }
  }
  const parsedRoutes = await readRouteDestinations(client, routes);
  const droplets = await readDroplets(client, parsedApps);
  const spaceQuota = await readSpaceQuota(client, spaceDoc);
  const orgQuota = organizationGuid
    ? await readOrganizationQuota(client, organizationGuid)
    : undefined;
  const orgUsage = organizationGuid
    ? await readOrganizationUsage(client, organizationGuid)
    : undefined;
  const resolvedTarget: CfTargetInfo = {
    ...target,
    space: spaceName,
    spaceGuid,
    organizationGuid,
  };
  const evidence: CfSpaceEvidence = {
    target: resolvedTarget,
    space: { guid: spaceGuid, name: spaceName, organizationGuid },
    apps: parsedApps,
    processes: processes.map((process) => readProcess(process)),
    serviceInstances,
    bindings: enrichBindings(bindingRefs, serviceInstances),
    bindingsAvailable,
    routes: parsedRoutes,
    droplets,
    spaceQuota,
    orgQuota,
    orgUsage,
    securityGroups,
  };

  if (options.deep === true) {
    const appDetails: Record<string, CfAppEvidence> = {};

    for (const app of parsedApps.slice(0, 50)) {
      appDetails[app.guid] = await collectAppEvidence(client, resolvedTarget, app.name, {
        ...options,
        spaceName: undefined,
      });
    }

    evidence.appDetails = appDetails;
  }

  return evidence;
}

async function readBuilds(client: CfClient, appGuid: string): Promise<CfBuildEvidence[]> {
  const builds = await optionalList(
    client,
    `/v3/builds?app_guids=${appGuid}&order_by=-created_at&per_page=20`
  );

  return builds.map((build) => {
    const lifecycle = isRecord(build.lifecycle) ? build.lifecycle : undefined;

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

async function readTasks(client: CfClient, appGuid: string): Promise<CfTaskEvidence[]> {
  const tasks = await optionalList(
    client,
    `/v3/apps/${appGuid}/tasks?order_by=-created_at&per_page=100`
  );

  return tasks.map((task) => {
    const result = isRecord(task.result) ? task.result : undefined;

    return {
      guid: readString(task, 'guid') ?? 'unknown',
      name: readString(task, 'name'),
      state: readString(task, 'state'),
      command: redactOptional(readString(task, 'command')),
      createdAt: readString(task, 'created_at'),
      memoryInMb: readNumber(task, 'memory_in_mb'),
      diskInMb: readNumber(task, 'disk_in_mb'),
      failureReason: readString(result, 'failure_reason'),
    };
  });
}

async function readSidecars(client: CfClient, appGuid: string): Promise<CfSidecarEvidence[]> {
  const sidecars = await optionalList(client, `/v3/apps/${appGuid}/sidecars`);

  return sidecars.map((sidecar) => ({
    name: readString(sidecar, 'name') ?? 'unnamed',
    command: redactOptional(readString(sidecar, 'command')),
    memoryInMb: readNumber(sidecar, 'memory_in_mb'),
    processTypes: Array.isArray(sidecar.process_types) ? sidecar.process_types.map(String) : [],
  }));
}

async function readAllAuditEvents(client: CfClient, appGuid: string): Promise<CfEventEvidence[]> {
  const events = await optionalList(
    client,
    `/v3/audit_events?target_guids=${appGuid}&order_by=-created_at&per_page=100`
  );

  return events.map((event) => {
    const data = isRecord(event.data) ? event.data : undefined;

    return {
      guid: readString(event, 'guid') ?? 'unknown',
      type: readString(event, 'type') ?? 'unknown',
      createdAt: readString(event, 'created_at') ?? '',
      actor: readString(isRecord(event.actor) ? event.actor : undefined, 'name'),
      data: data ? (redactDeep(data) as Record<string, unknown>) : undefined,
    };
  });
}

async function readSecurityGroups(
  client: CfClient,
  spaceGuid: string
): Promise<CfSecurityGroupEvidence[]> {
  const [running, staging] = await Promise.all([
    optionalList(client, `/v3/spaces/${spaceGuid}/running_security_groups?per_page=5000`),
    optionalList(client, `/v3/spaces/${spaceGuid}/staging_security_groups?per_page=5000`),
  ]);
  const merged = new Map<string, CfSecurityGroupEvidence>();

  for (const [phase, groups] of [
    ['running', running],
    ['staging', staging],
  ] as const) {
    for (const group of groups) {
      const name = readString(group, 'name') ?? 'unnamed';
      const rules = Array.isArray(group.rules) ? group.rules.filter(isRecord) : [];
      const current = merged.get(name) ?? {
        guid: readString(group, 'guid'),
        name,
        rulesCount: rules.length,
        hasPrivateCidr: rules.some((rule) =>
          /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(
            readString(rule, 'destination')?.split('/')[0] ?? ''
          )
        ),
      };

      current[phase] = true;
      merged.set(name, current);
    }
  }

  return [...merged.values()];
}

async function readEnv(client: CfClient, guid: string): Promise<CfEnvEvidence> {
  let body: Record<string, unknown>;

  try {
    body = await client.get<Record<string, unknown>>(`/v3/apps/${guid}/env`);
  } catch (error) {
    if (error instanceof CfApiError) {
      return {
        available: false,
        unavailableReason: error.title ?? 'The app environment is not readable.',
        variables: {},
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      };
    }

    throw error;
  }

  const variables = readStringRecord(body.environment_variables);
  const staging = readStringRecord(body.staging_env_json);
  const running = readStringRecord(body.running_env_json);
  const systemNames = isRecord(body.system_env_json)
    ? Object.keys(body.system_env_json).sort()
    : [];

  return {
    available: true,
    variables,
    stagingNames: Object.keys(staging).sort(),
    runningNames: Object.keys(running).sort(),
    stagingSelected: selectKeys(staging),
    runningSelected: selectKeys(running),
    systemNames,
  };
}

async function readProcessDetail(
  client: CfClient,
  appGuid: string,
  process: CfProcessResource
): Promise<CfProcessResource> {
  try {
    const body = await client.get<Record<string, unknown>>(
      `/v3/apps/${appGuid}/processes/${encodeURIComponent(process.type)}`
    );
    return readProcess(body);
  } catch (error) {
    if (error instanceof CfApiError) {
      return process;
    }

    throw error;
  }
}

async function readProcessStats(client: CfClient, processGuid: string): Promise<CfProcessStats[]> {
  try {
    const body = await client.get<Record<string, unknown>>(`/v3/processes/${processGuid}/stats`);
    const resources = Array.isArray(body.resources) ? body.resources.filter(isRecord) : [];
    return resources.map(readStats);
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }
}

async function readBindingRefs(client: CfClient, path: string): Promise<CfBindingResource[]> {
  if (path.includes('service_instance_guids=&')) {
    return [];
  }

  const resources = await client.list<Record<string, unknown>>(path);
  return resources.map((resource) => {
    const serviceInstanceGuid = readRelationshipGuid(resource, 'service_instance');
    return {
      guid: readString(resource, 'guid') ?? 'unknown',
      name: readString(resource, 'name') ?? 'unnamed',
      type: readString(resource, 'type'),
      serviceInstanceGuid,
      tags: [],
    };
  });
}

async function readServiceInstances(
  client: CfClient,
  guids: string[]
): Promise<CfServiceInstanceResource[]> {
  const unique = [...new Set(guids)];

  if (unique.length === 0) {
    return [];
  }

  const query = new URLSearchParams({
    guids: unique.join(','),
    'fields[service_plan]': 'name',
    per_page: '5000',
  });
  let result;

  try {
    result = await client.listWithIncluded<Record<string, unknown>>(
      `/v3/service_instances?${query.toString()}`
    );
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }

  const plans = new Map<string, string>();

  for (const plan of result.included.service_plans ?? []) {
    if (isRecord(plan) && typeof plan.guid === 'string' && typeof plan.name === 'string') {
      plans.set(plan.guid, plan.name);
    }
  }

  return result.resources.map((resource) => readServiceInstance(resource, plans));
}

async function readServiceInstancesForSpace(
  client: CfClient,
  spaceGuid: string
): Promise<CfServiceInstanceResource[]> {
  const query = new URLSearchParams({
    space_guids: spaceGuid,
    'fields[service_plan]': 'name',
    per_page: '5000',
  });
  let result;

  try {
    result = await client.listWithIncluded<Record<string, unknown>>(
      `/v3/service_instances?${query.toString()}`
    );
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }

  const plans = new Map<string, string>();

  for (const plan of result.included.service_plans ?? []) {
    if (isRecord(plan) && typeof plan.guid === 'string' && typeof plan.name === 'string') {
      plans.set(plan.guid, plan.name);
    }
  }

  return result.resources.map((resource) => readServiceInstance(resource, plans));
}

function readServiceInstance(
  resource: Record<string, unknown>,
  plans: Map<string, string>
): CfServiceInstanceResource {
  const planGuid = readRelationshipGuid(resource, 'service_plan');
  const lastOperation = isRecord(resource.last_operation) ? resource.last_operation : undefined;

  return {
    guid: readString(resource, 'guid') ?? 'unknown',
    name: readString(resource, 'name') ?? 'unnamed',
    type: readString(resource, 'type'),
    tags: Array.isArray(resource.tags) ? resource.tags.map(String) : [],
    planName: planGuid ? plans.get(planGuid) : undefined,
    lastOperation: lastOperation
      ? {
          type: readString(lastOperation, 'type'),
          state: readString(lastOperation, 'state'),
          description: redactOptional(readString(lastOperation, 'description')),
        }
      : undefined,
  };
}

async function safeBindingRefs(
  client: CfClient,
  path: string
): Promise<{ bindings: CfBindingResource[]; available: boolean }> {
  try {
    return { bindings: await readBindingRefs(client, path), available: true };
  } catch (error) {
    if (error instanceof CfApiError) {
      return { bindings: [], available: false };
    }

    throw error;
  }
}

function enrichBindings(
  bindings: CfBindingResource[],
  instances: CfServiceInstanceResource[]
): CfBindingResource[] {
  const byGuid = new Map(instances.map((instance) => [instance.guid, instance]));

  return bindings.map((binding) => {
    const instance = binding.serviceInstanceGuid
      ? byGuid.get(binding.serviceInstanceGuid)
      : undefined;

    return {
      ...binding,
      serviceInstanceName: instance?.name,
      planName: instance?.planName,
      offeringName: instance?.offeringName,
      tags: instance?.tags ?? binding.tags,
    };
  });
}

async function readCrashEvents(client: CfClient, appGuid: string): Promise<CfCrashEvent[]> {
  let events: Record<string, unknown>[];

  try {
    events = await client.list<Record<string, unknown>>(
      `/v3/audit_events?target_guids=${appGuid}&types=audit.app.process.crash&order_by=-created_at&per_page=20`
    );
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }

  return events.map((event) => {
    const data = isRecord(event.data) ? event.data : {};
    return {
      guid: readString(event, 'guid') ?? 'unknown',
      type: readString(event, 'type') ?? 'audit.app.process.crash',
      createdAt: readString(event, 'created_at') ?? '',
      exitStatus: readNumber(data, 'exit_status'),
      exitDescription: redactOptional(readString(data, 'exit_description')),
      reason: readString(data, 'reason'),
      instanceIndex: readNumber(data, 'index'),
    };
  });
}

async function readDeployment(
  client: CfClient,
  appGuid: string
): Promise<CfDeploymentEvidence | undefined> {
  let deployments: Record<string, unknown>[];

  try {
    deployments = await client.list<Record<string, unknown>>(
      `/v3/deployments?app_guids=${appGuid}&order_by=-created_at&per_page=1`
    );
  } catch (error) {
    if (error instanceof CfApiError) {
      return undefined;
    }

    throw error;
  }

  const deployment = deployments[0];

  if (!deployment) {
    return undefined;
  }

  const status = isRecord(deployment.status) ? deployment.status : undefined;

  return {
    guid: readString(deployment, 'guid') ?? 'unknown',
    statusValue: readString(status, 'value'),
    statusReason: readString(status, 'reason'),
    createdAt: readString(deployment, 'created_at'),
    updatedAt: readString(deployment, 'updated_at'),
  };
}

async function readEnvGroups(client: CfClient): Promise<CfAppEvidence['envGroups']> {
  const [running, staging] = await Promise.all([
    optionalGet(client, '/v3/environment_variable_groups/running'),
    optionalGet(client, '/v3/environment_variable_groups/staging'),
  ]);

  return {
    running: readEnvGroup(running),
    staging: readEnvGroup(staging),
  };
}

function readEnvGroup(
  value: Record<string, unknown> | undefined
): CfEnvironmentVariableGroup | undefined {
  if (!value) {
    return undefined;
  }

  const variables = isRecord(value.var) ? value.var : {};
  return { names: Object.keys(variables).sort() };
}

function readDroplet(value: Record<string, unknown> | undefined): CfDropletEvidence | undefined {
  if (!value) {
    return undefined;
  }

  const buildpacks = Array.isArray(value.buildpacks) ? value.buildpacks.filter(isRecord) : [];

  return {
    guid: readString(value, 'guid'),
    stack: readString(value, 'stack'),
    buildpacks: buildpacks.map((buildpack) => ({
      name: readString(buildpack, 'name') ?? readString(buildpack, 'buildpack_name'),
      version: readString(buildpack, 'version'),
      detectOutput: readString(buildpack, 'detect_output'),
    })),
  };
}

async function readDroplets(
  client: CfClient,
  apps: CfAppResource[]
): Promise<Record<string, CfDropletEvidence>> {
  const result: Record<string, CfDropletEvidence> = {};

  await Promise.all(
    apps.slice(0, 100).map(async (app) => {
      const droplet = await optionalGet(client, `/v3/apps/${app.guid}/droplets/current`);
      const parsed = readDroplet(droplet);

      if (parsed) {
        result[app.guid] = parsed;
      }
    })
  );

  return result;
}

async function readRouteDestinations(
  client: CfClient,
  routes: Record<string, unknown>[]
): Promise<CfSpaceRoute[]> {
  const result: CfSpaceRoute[] = [];

  for (const route of routes.slice(0, 200)) {
    const parsed = readRoute(route);
    const destinations = await optionalList(client, `/v3/routes/${parsed.guid}/destinations`);
    result.push({
      ...parsed,
      destinationCount: destinations.length,
      destinations: destinations.map((destination) => ({
        appGuid: readRelationshipGuid(destination, 'app'),
        appName: readString(destination, 'app_name'),
      })),
    });
  }

  return result;
}

async function readSpaceQuota(
  client: CfClient,
  space: Record<string, unknown>
): Promise<CfQuotaEvidence | undefined> {
  const quotaGuid = readRelationshipGuid(space, 'quota');

  if (!quotaGuid) {
    return undefined;
  }

  const quota = await optionalGet(client, `/v3/space_quotas/${quotaGuid}`);
  return readQuota(quota, quotaGuid);
}

async function readOrganizationUsage(
  client: CfClient,
  organizationGuid: string
): Promise<{ memoryInMb?: number; startedInstances?: number } | undefined> {
  const body = await optionalGet(client, `/v3/organizations/${organizationGuid}/usage_summary`);

  if (!body) {
    return undefined;
  }

  const summary = isRecord(body.usage_summary) ? body.usage_summary : body;
  return {
    memoryInMb: readNumber(summary, 'memory_in_mb'),
    startedInstances: readNumber(summary, 'started_instances'),
  };
}

async function readOrganizationQuota(
  client: CfClient,
  organizationGuid: string
): Promise<CfQuotaEvidence | undefined> {
  const organization = await optionalGet(client, `/v3/organizations/${organizationGuid}`);

  if (!organization) {
    return undefined;
  }

  const quotaGuid = readRelationshipGuid(organization, 'quota');

  if (!quotaGuid) {
    return undefined;
  }

  const quota = await optionalGet(client, `/v3/organization_quotas/${quotaGuid}`);
  return readQuota(quota, quotaGuid);
}

function readQuota(
  value: Record<string, unknown> | undefined,
  guid: string
): CfQuotaEvidence | undefined {
  if (!value) {
    return undefined;
  }

  const apps = isRecord(value.apps) ? value.apps : undefined;
  const services = isRecord(value.services) ? value.services : undefined;
  const routes = isRecord(value.routes) ? value.routes : undefined;

  return {
    guid: readString(value, 'guid') ?? guid,
    name: readString(value, 'name'),
    totalMemoryMb: readNumber(apps, 'total_memory_in_mb'),
    totalInstances: readNumber(apps, 'total_instances'),
    totalServiceInstances: readNumber(services, 'total_service_instances'),
    totalServiceKeys: readNumber(services, 'total_service_keys'),
    totalRoutes: readNumber(routes, 'total_routes'),
  };
}

async function optionalGet(
  client: CfClient,
  path: string
): Promise<Record<string, unknown> | undefined> {
  try {
    return await client.get<Record<string, unknown>>(path);
  } catch (error) {
    if (error instanceof CfApiError) {
      return undefined;
    }

    throw error;
  }
}

async function optionalList(client: CfClient, path: string): Promise<Record<string, unknown>[]> {
  try {
    return await client.list<Record<string, unknown>>(path);
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }
}

function readAppResource(value: Record<string, unknown>): CfAppResource {
  return {
    guid: readString(value, 'guid') ?? 'unknown',
    name: readString(value, 'name') ?? 'unnamed',
    state: readString(value, 'state'),
    spaceGuid: readRelationshipGuid(value, 'space'),
    createdAt: readString(value, 'created_at'),
  };
}

function readProcess(value: Record<string, unknown>, fallbackAppGuid?: string): CfProcessResource {
  return {
    guid: readString(value, 'guid') ?? 'unknown',
    appGuid: readRelationshipGuid(value, 'app') ?? fallbackAppGuid,
    type: readString(value, 'type') ?? 'web',
    instances: readNumber(value, 'instances') ?? 0,
    memoryInMb: readNumber(value, 'memory_in_mb') ?? 0,
    diskInMb: readNumber(value, 'disk_in_mb') ?? 0,
    command: redactOptional(readString(value, 'command')),
    healthCheck: readHealthCheck(value.health_check),
    readinessHealthCheck: readHealthCheck(value.readiness_health_check),
  };
}

function readHealthCheck(value: unknown): CfHealthCheck | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const data = isRecord(value.data) ? value.data : undefined;

  return {
    type: readString(value, 'type'),
    endpoint: readString(data, 'endpoint'),
    timeout: readNumber(data, 'timeout'),
    invocationTimeout: readNumber(data, 'invocation_timeout'),
    interval: readNumber(data, 'interval'),
  };
}

function readStats(value: Record<string, unknown>): CfProcessStats {
  const usage = isRecord(value.usage) ? value.usage : undefined;
  return {
    processType: readString(value, 'type'),
    index: readNumber(value, 'index') ?? 0,
    state: readString(value, 'state'),
    memBytes: readNumber(usage, 'mem'),
    memQuotaBytes: readNumber(value, 'mem_quota'),
    diskBytes: readNumber(usage, 'disk'),
    diskQuotaBytes: readNumber(value, 'disk_quota'),
    uptimeSeconds: readNumber(value, 'uptime'),
    cpuPercent: readNumber(usage, 'cpu'),
    cpuEntitlementPercent:
      readNumber(usage, 'cpu_entitlement') ?? readNumber(value, 'cpu_entitlement'),
    logRateBytesPerSecond: readNumber(usage, 'log_rate') ?? readNumber(value, 'log_rate'),
    logRateLimitBytesPerSecond:
      readNumber(value, 'log_rate_limit') ?? readNumber(usage, 'log_rate_limit'),
    details: readString(value, 'details'),
    isolationSegment: readString(value, 'isolation_segment'),
    host: readString(value, 'host'),
  };
}

function readRoute(value: Record<string, unknown>): CfRouteResource {
  return {
    guid: readString(value, 'guid') ?? 'unknown',
    url: readString(value, 'url') ?? readString(value, 'path') ?? 'unknown',
    path: readString(value, 'path'),
  };
}

function readString(value: Record<string, unknown> | undefined, key: string): string | undefined {
  const entry = value?.[key];
  return typeof entry === 'string' && entry.trim() ? entry.trim() : undefined;
}

function readNumber(value: Record<string, unknown> | undefined, key: string): number | undefined {
  const entry = value?.[key];

  if (typeof entry === 'number' && Number.isFinite(entry)) {
    return entry;
  }

  if (typeof entry === 'string' && entry.trim() && Number.isFinite(Number(entry))) {
    return Number(entry);
  }

  return undefined;
}

function readBoolean(value: Record<string, unknown> | undefined, key: string): boolean | undefined {
  const entry = value?.[key];
  return typeof entry === 'boolean' ? entry : undefined;
}

function readRelationshipGuid(value: Record<string, unknown>, key: string): string | undefined {
  const relationships = isRecord(value.relationships) ? value.relationships : undefined;
  const relationship = isRecord(relationships?.[key]) ? relationships[key] : undefined;
  const data = isRecord(relationship?.data) ? relationship.data : undefined;
  return readString(data, 'guid');
}

function readStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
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

function selectKeys(value: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};

  for (const key of SELECTED_ENV_KEYS) {
    if (value[key] !== undefined) {
      result[key] = value[key];
    }
  }

  return result;
}

function redactOptional(value: string | undefined): string | undefined {
  return value === undefined ? undefined : redactText(value);
}

function isString(value: string | undefined): value is string {
  return typeof value === 'string' && value.length > 0;
}
