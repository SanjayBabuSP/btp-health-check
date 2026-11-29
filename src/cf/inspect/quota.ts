import type { CfClient } from '../client';
import { resolveSpaceGuidByName } from '../evidence';
import type { CfProcessResource, CfQuotaEvidence, CfQuotaSummary, CfTargetInfo } from '../types';
import type { ReportFinding } from '../../report/types';
import { isRecord } from '../../utils';
import {
  finding,
  optionalGet,
  readNumber,
  readRecord,
  readRelationshipGuid,
  readString,
} from './util';

/** Collects space/org quota, usage and the largest app memory footprint. */
export async function collectQuota(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<CfQuotaSummary> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const space = await optionalGet(
    (path) => client.get<Record<string, unknown>>(path),
    `/v3/spaces/${spaceGuid}`
  );
  const organizationGuid =
    target.organizationGuid ?? readRelationshipGuid(space ?? {}, 'organization');
  const spaceQuotaGuid = readRelationshipGuid(space ?? {}, 'quota');
  const spaceQuota = spaceQuotaGuid
    ? readQuota(
        await optionalGet(
          (path) => client.get<Record<string, unknown>>(path),
          `/v3/space_quotas/${spaceQuotaGuid}`
        ),
        spaceQuotaGuid
      )
    : undefined;
  const orgQuotaGuid = organizationGuid
    ? readRelationshipGuid(
        (await optionalGet(
          (path) => client.get<Record<string, unknown>>(path),
          `/v3/organizations/${organizationGuid}`
        )) ?? {},
        'quota'
      )
    : undefined;
  const orgQuota = orgQuotaGuid
    ? readQuota(
        await optionalGet(
          (path) => client.get<Record<string, unknown>>(path),
          `/v3/organization_quotas/${orgQuotaGuid}`
        ),
        orgQuotaGuid
      )
    : undefined;
  const usage = organizationGuid
    ? await optionalGet(
        (path) => client.get<Record<string, unknown>>(path),
        `/v3/organizations/${organizationGuid}/usage_summary`
      )
    : undefined;
  const usageBody = isRecord(usage?.usage_summary) ? usage.usage_summary : usage;
  const processes = await client.list<Record<string, unknown>>(
    `/v3/processes?space_guids=${spaceGuid}&per_page=5000`
  );
  const appMemory = new Map<string, number>();

  for (const process of processes) {
    const appGuid = readRelationshipGuid(process, 'app') ?? 'unknown';
    const memory = processMemoryMb(process);
    appMemory.set(appGuid, (appMemory.get(appGuid) ?? 0) + memory);
  }

  return {
    space: spaceQuota,
    org: orgQuota,
    orgUsage: {
      memoryInMb: readNumber(usageBody ?? undefined, 'memory_in_mb'),
      startedInstances: readNumber(usageBody ?? undefined, 'started_instances'),
    },
    appsMemoryUsedMb: [...appMemory.values()].reduce((total, value) => total + value, 0),
    largestAppMemoryMb: [...appMemory.values()].reduce((max, value) => Math.max(max, value), 0),
  };
}

/** Analyses quota headroom, including the 2x memory a blue-green deploy needs. */
export function analyzeQuota(quota: CfQuotaSummary): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const used = quota.appsMemoryUsedMb ?? 0;
  const total = quota.space?.totalMemoryMb ?? quota.org?.totalMemoryMb;
  const ratio = total && total > 0 ? used / total : undefined;

  if (total === undefined) {
    findings.push(
      finding('info', 'space.quota', 'No memory quota', {
        cause: 'No space or organization memory quota is assigned.',
      })
    );
    return findings;
  }

  if (ratio !== undefined && ratio >= 0.8) {
    findings.push(
      finding('warn', 'space.quota', 'Space memory quota is nearly full', {
        cause: `Apps use ${used} MB of the ${total} MB quota (${(ratio * 100).toFixed(1)}%).`,
        fix: 'Raise the quota or remove unused app memory before the next deployment.',
        evidence: { usedMb: used, totalMb: total, ratio: Number(ratio.toFixed(3)) },
      })
    );
  }

  const headroom = Math.max(0, total - used);
  const largest = quota.largestAppMemoryMb ?? 0;

  if (largest > 0 && headroom < largest) {
    findings.push(
      finding('warn', 'space.blue-green-headroom', 'Not enough memory for a blue-green deploy', {
        cause: `Only ${headroom} MB is free, but the largest app needs ${largest} MB. A blue-green deploy needs 2x the app memory.`,
        fix: 'Free memory, raise the quota or use a rolling deploy.',
        evidence: { headroomMb: headroom, largestAppMemoryMb: largest, totalMb: total },
      })
    );
  }

  if (findings.length === 0) {
    findings.push(
      finding('pass', 'cf.quota.headroom', 'Quota headroom looks sufficient', {
        cause: `${headroom} MB is free; the largest app needs ${largest} MB.`,
        evidence: { headroomMb: headroom, largestAppMemoryMb: largest, totalMb: total },
      })
    );
  }

  return findings;
}

function readQuota(
  value: Record<string, unknown> | undefined,
  guid: string
): CfQuotaEvidence | undefined {
  if (!value) {
    return undefined;
  }

  const apps = readRecord(value, 'apps');
  const services = readRecord(value, 'services');
  const routes = readRecord(value, 'routes');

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

function processMemoryMb(process: Record<string, unknown> | CfProcessResource): number {
  const value = process as Record<string, unknown>;
  const instances = readNumber(value, 'instances') ?? 0;
  const memory = readNumber(value, 'memory_in_mb') ?? 0;
  return instances * memory;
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
