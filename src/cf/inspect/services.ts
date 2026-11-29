import type { CfClient } from '../client';
import { resolveSpaceGuidByName } from '../evidence';
import type { CfEnvironment, CfServiceDetail, CfServiceSummary, CfTargetInfo } from '../types';
import type { ReportFinding } from '../../report/types';
import { isRecord } from '../../utils';
import { finding, optionalList, readRecord, readRelationshipGuid, readString } from './util';

/** Collects service instances with plan, operation, binding and key counts. */
export async function collectServices(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<CfServiceSummary[]> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const query = new URLSearchParams({
    space_guids: spaceGuid,
    'fields[service_plan]': 'name',
    per_page: '5000',
  });
  const instances = await client.listWithIncluded<Record<string, unknown>>(
    `/v3/service_instances?${query.toString()}`
  );
  const planNames = new Map<string, string>();

  for (const plan of instances.included.service_plans ?? []) {
    if (isRecord(plan) && typeof plan.guid === 'string' && typeof plan.name === 'string') {
      planNames.set(plan.guid, plan.name);
    }
  }

  const guids = instances.resources
    .map((instance) => readString(instance, 'guid'))
    .filter((value): value is string => Boolean(value));
  const bindings = await readBindings(client, guids);
  const counts = countBindings(bindings);

  return instances.resources
    .map((instance) => {
      const guid = readString(instance, 'guid') ?? 'unknown';
      const planGuid = readRelationshipGuid(instance, 'service_plan');
      const lastOperation = readRecord(instance, 'last_operation');
      const countsForInstance = counts.get(guid) ?? { app: 0, key: 0 };

      return {
        guid,
        name: readString(instance, 'name') ?? 'unnamed',
        type: readString(instance, 'type'),
        planName: planGuid ? planNames.get(planGuid) : undefined,
        lastOperation: lastOperation
          ? {
              type: readString(lastOperation, 'type'),
              state: readString(lastOperation, 'state'),
              description: readString(lastOperation, 'description'),
            }
          : undefined,
        boundApps: countsForInstance.app,
        keyCount: countsForInstance.key,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** Analyses service operations, orphaned instances and trial plans. */
export function analyzeServices(
  services: CfServiceSummary[],
  options: { env?: CfEnvironment } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const failed = services.filter((service) => service.lastOperation?.state === 'failed');
  const inProgress = services.filter((service) =>
    /in.?progress/i.test(service.lastOperation?.state ?? '')
  );
  const orphaned = services.filter((service) => service.boundApps === 0 && service.keyCount === 0);
  const trial = services.filter((service) => /lite|trial|free/i.test(service.planName ?? ''));

  if (failed.length > 0) {
    findings.push(
      finding('fail', 'cf.services.failed-operation', 'Failed service operations', {
        cause: `${failed.length} service instance(s) failed their last operation: ${failed
          .map((service) => service.name)
          .join(', ')}.`,
        fix: 'Read the operation description and re-run the service operation after fixing the broker error.',
        evidence: {
          services: failed.map((service) => ({
            name: service.name,
            state: service.lastOperation?.state,
          })),
        },
        next: ['btp-health-check cf service <name>'],
      })
    );
  }

  if (inProgress.length > 0) {
    findings.push(
      finding('info', 'cf.services.in-progress', 'Service operations in progress', {
        cause: `${inProgress.length} service operation(s) are still in progress.`,
        fix: 'Wait for the operation to finish before diagnosing bindings.',
        evidence: { services: inProgress.map((service) => service.name) },
      })
    );
  }

  if (orphaned.length > 0) {
    findings.push(
      finding('info', 'cf.services.unbound', 'Unbound service instances', {
        cause: `${orphaned.length} service instance(s) have no app binding and no service key: ${orphaned
          .map((service) => service.name)
          .join(', ')}.`,
        fix: 'Delete unused instances to reduce cost and credential surface.',
        evidence: { services: orphaned.map((service) => service.name) },
      })
    );
  }

  if (options.env === 'prod' && trial.length > 0) {
    findings.push(
      finding('warn', 'cf.services.trial-plan', 'Trial or lite plan in production', {
        cause: `${trial.length} service instance(s) use a lite/trial/free plan: ${trial
          .map((service) => `${service.name} (${service.planName})`)
          .join(', ')}.`,
        fix: 'Move production services to a supported service plan.',
        evidence: { services: trial.map((service) => service.name) },
      })
    );
  }

  if (services.length === 0) {
    findings.push(
      finding('info', 'cf.services.empty', 'No service instances', {
        cause: 'The targeted space has no service instances.',
      })
    );
  }

  return findings;
}

/** Collects one service instance with bound app names, keys and offering. */
export async function collectService(
  client: CfClient,
  target: CfTargetInfo,
  name: string,
  spaceName?: string
): Promise<CfServiceDetail> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const query = new URLSearchParams({
    names: name,
    space_guids: spaceGuid,
    'fields[service_plan]': 'name',
    per_page: '2',
  });
  const result = await client.listWithIncluded<Record<string, unknown>>(
    `/v3/service_instances?${query.toString()}`
  );
  const instance = result.resources[0];

  if (!instance) {
    throw new Error(
      `Service instance "${name}" was not found${target.space ? ` in space "${target.space}"` : ''}.`
    );
  }

  const guid = readString(instance, 'guid') ?? 'unknown';
  const planGuid = readRelationshipGuid(instance, 'service_plan');
  const planNames = new Map<string, string>();

  for (const plan of result.included.service_plans ?? []) {
    if (isRecord(plan) && typeof plan.guid === 'string' && typeof plan.name === 'string') {
      planNames.set(plan.guid, plan.name);
    }
  }

  let offeringName: string | undefined;
  let offeringGuid: string | undefined;

  if (planGuid) {
    const plan = await optionalGetRecord(client, `/v3/service_plans/${planGuid}`);

    if (plan) {
      offeringGuid = readRelationshipGuid(plan, 'service_offering');

      if (offeringGuid) {
        const offering = await optionalGetRecord(client, `/v3/service_offerings/${offeringGuid}`);
        offeringName = readString(offering, 'name');
      }
    }
  }

  const bindings = await readBindings(client, [guid]);
  const appNames = await readAppNames(client, spaceGuid);
  const serviceKeyNames: string[] = [];
  const boundAppNames: string[] = [];
  const keyCreated: string[] = [];

  for (const binding of bindings) {
    if (readString(binding, 'type') === 'key') {
      serviceKeyNames.push(readString(binding, 'name') ?? 'unnamed');
      const created = readString(binding, 'created_at');

      if (created) {
        keyCreated.push(created);
      }
    } else {
      const appGuid = readRelationshipGuid(binding, 'app');
      const appName = appGuid ? appNames.get(appGuid) : undefined;

      if (appName) {
        boundAppNames.push(appName);
      }
    }
  }

  const oldestKeyAgeDays = oldestAgeDays(keyCreated);
  const lastOperation = readRecord(instance, 'last_operation');

  return {
    guid,
    name: readString(instance, 'name') ?? name,
    type: readString(instance, 'type'),
    planName: planGuid ? planNames.get(planGuid) : undefined,
    offeringName,
    lastOperation: lastOperation
      ? {
          type: readString(lastOperation, 'type'),
          state: readString(lastOperation, 'state'),
          description: readString(lastOperation, 'description'),
        }
      : undefined,
    boundApps: boundAppNames.length,
    keyCount: serviceKeyNames.length,
    boundAppNames: boundAppNames.sort(),
    serviceKeyNames: serviceKeyNames.sort(),
    oldestKeyAgeDays,
  };
}

/** Analyses one service instance. */
export function analyzeService(
  service: CfServiceDetail,
  options: { env?: CfEnvironment } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];

  if (service.lastOperation?.state === 'failed') {
    findings.push(
      finding('fail', 'cf.service.failed-operation', 'Last service operation failed', {
        cause: `The last operation on ${service.name} failed.`,
        fix: 'Read the operation description and retry after fixing the broker error.',
        evidence: { operation: service.lastOperation },
      })
    );
  }

  if (service.keyCount > 2) {
    findings.push(
      finding('warn', 'cf.service.keys', 'Many service keys', {
        cause: `${service.name} has ${service.keyCount} service keys.`,
        fix: 'Delete unused keys and rotate credentials.',
        evidence: { keys: service.serviceKeyNames },
        next: ['btp-health-check cf service-keys <name>'],
      })
    );
  }

  if ((service.oldestKeyAgeDays ?? 0) > 90) {
    findings.push(
      finding('warn', 'cf.service.keys-old', 'Old service key', {
        cause: `The oldest service key is ${service.oldestKeyAgeDays} days old.`,
        fix: 'Rotate long-lived service keys.',
        evidence: { ageDays: service.oldestKeyAgeDays },
      })
    );
  }

  if (service.boundApps === 0 && service.keyCount === 0) {
    findings.push(
      finding('info', 'cf.service.unbound', 'Service instance is unused', {
        cause: 'No app is bound and no service key exists.',
        fix: 'Delete the instance or bind it to the intended app.',
      })
    );
  }

  if (options.env === 'prod' && /lite|trial|free/i.test(service.planName ?? '')) {
    findings.push(
      finding('warn', 'cf.service.trial-plan', 'Trial or lite plan in production', {
        cause: `The plan "${service.planName}" looks like a trial/lite plan.`,
        fix: 'Move production services to a supported service plan.',
        evidence: { plan: service.planName, offering: service.offeringName },
      })
    );
  }

  if (findings.length === 0) {
    findings.push(
      finding('pass', 'cf.service.healthy', 'Service instance looks healthy', {
        cause: 'No failed operation, key hygiene or binding issue was found.',
        evidence: { plan: service.planName, boundApps: service.boundAppNames },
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

async function readBindings(
  client: CfClient,
  instanceGuids: string[]
): Promise<Record<string, unknown>[]> {
  const unique = [...new Set(instanceGuids)].filter(Boolean);

  if (unique.length === 0) {
    return [];
  }

  return optionalList(
    (path) => client.list<Record<string, unknown>>(path),
    `/v3/service_credential_bindings?service_instance_guids=${unique.join(',')}&per_page=5000`
  );
}

async function readAppNames(client: CfClient, spaceGuid: string): Promise<Map<string, string>> {
  const apps = await optionalList(
    (path) => client.list<Record<string, unknown>>(path),
    `/v3/apps?space_guids=${spaceGuid}&per_page=5000`
  );
  const names = new Map<string, string>();

  for (const app of apps) {
    const guid = readString(app, 'guid');
    const name = readString(app, 'name');

    if (guid && name) {
      names.set(guid, name);
    }
  }

  return names;
}

function countBindings(
  bindings: Record<string, unknown>[]
): Map<string, { app: number; key: number }> {
  const counts = new Map<string, { app: number; key: number }>();

  for (const binding of bindings) {
    const instanceGuid = readRelationshipGuid(binding, 'service_instance');

    if (!instanceGuid) {
      continue;
    }

    const current = counts.get(instanceGuid) ?? { app: 0, key: 0 };

    if (readString(binding, 'type') === 'key') {
      current.key += 1;
    } else {
      current.app += 1;
    }

    counts.set(instanceGuid, current);
  }

  return counts;
}

async function optionalGetRecord(
  client: CfClient,
  path: string
): Promise<Record<string, unknown> | undefined> {
  try {
    return await client.get<Record<string, unknown>>(path);
  } catch {
    return undefined;
  }
}

function oldestAgeDays(values: string[]): number | undefined {
  const times = values
    .map((value) => new Date(value).getTime())
    .filter((value) => Number.isFinite(value));

  if (times.length === 0) {
    return undefined;
  }

  return Math.max(0, Math.floor((Date.now() - Math.min(...times)) / 86400000));
}
