import type { CfClient } from '../client';
import { resolveSpaceGuidByName } from '../evidence';
import type { CfSecurityGroupEvidence, CfTargetInfo } from '../types';
import type { ReportFinding } from '../../report/types';
import { isRecord } from '../../utils';
import { finding, readString } from './util';

/** Collects running and staging security groups for a space. */
export async function collectSecurityGroups(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<CfSecurityGroupEvidence[]> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const [running, staging] = await Promise.all([
    client.list<Record<string, unknown>>(
      `/v3/spaces/${spaceGuid}/running_security_groups?per_page=5000`
    ),
    client.list<Record<string, unknown>>(
      `/v3/spaces/${spaceGuid}/staging_security_groups?per_page=5000`
    ),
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
        hasPrivateCidr: rules.some((rule) => isPrivateCidr(readString(rule, 'destination'))),
      };

      current[phase] = true;
      merged.set(name, current);
    }
  }

  return [...merged.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Analyses security groups for empty or private-only egress. */
export function analyzeSecurityGroups(groups: CfSecurityGroupEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const running = groups.filter((group) => group.running === true);

  if (running.length === 0) {
    findings.push(
      finding('warn', 'cf.security-groups.none', 'No running security groups', {
        cause: 'The space has no running security groups; egress may be blocked.',
        fix: 'Attach the default or a required egress security group to the space.',
        next: ['btp-health-check cf app <app>'],
      })
    );
  }

  const empty = running.filter((group) => group.rulesCount === 0);

  if (empty.length > 0) {
    findings.push(
      finding('warn', 'cf.security-groups.empty', 'Empty security group', {
        cause: `${empty.length} running security group(s) have no rules: ${empty
          .map((group) => group.name)
          .join(', ')}.`,
        fix: 'Add the required egress rules.',
        evidence: { groups: empty.map((group) => group.name) },
      })
    );
  }

  if (running.some((group) => group.hasPrivateCidr === true)) {
    findings.push(
      finding('info', 'cf.security-groups.private-egress', 'Private egress rule present', {
        cause: 'At least one running security group allows a private CIDR.',
        fix: 'If a backend call still gets ECONNREFUSED/ETIMEDOUT, check the exact host, port and protocol.',
        next: ['btp-health-check cf logs <app> --errors'],
      })
    );
  }

  if (groups.length === 0) {
    findings.push(
      finding('info', 'cf.security-groups.empty-list', 'No security groups', {
        cause: 'No security groups were returned for the space.',
      })
    );
  }

  return findings;
}

function isPrivateCidr(destination: string | undefined): boolean {
  if (!destination) {
    return false;
  }

  const [address] = destination.split('/');

  return /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address ?? '');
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
