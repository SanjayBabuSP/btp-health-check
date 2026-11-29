import type { CfClient } from '../client';
import type { CfRoleEntry, CfRoleSummary } from '../types';
import type { ReportFinding } from '../../report/types';
import { isRecord } from '../../utils';
import { finding, readRelationshipGuid, readString } from './util';

/** Extracts the UAA user id from a CF access token without exposing the token. */
export function userIdFromToken(token: string | undefined): string | undefined {
  const payload = decodeTokenPayload(token);
  return (
    (typeof payload?.user_id === 'string' ? payload.user_id : undefined) ??
    (typeof payload?.sub === 'string' ? payload.sub : undefined)
  );
}

/** Extracts the UAA user name from a CF access token without exposing the token. */
export function userNameFromToken(token: string | undefined): string | undefined {
  const payload = decodeTokenPayload(token);
  return typeof payload?.user_name === 'string' ? payload.user_name : undefined;
}

function decodeTokenPayload(token: string | undefined): Record<string, unknown> | undefined {
  if (!token) {
    return undefined;
  }

  const compact = token.replace(/^bearer\s+/i, '').trim();
  const payload = compact.split('.')[1];

  if (!payload) {
    return undefined;
  }

  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const decoded: unknown = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));

    return isRecord(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
}

/** Collects the current user's roles, including space and org names when available. */
export async function collectRoles(
  client: CfClient,
  userId: string | undefined,
  userName?: string
): Promise<CfRoleSummary> {
  const query = new URLSearchParams({ per_page: '5000' });

  if (userId) {
    query.set('user_guids', userId);
  }

  const result = await client.listWithIncluded<Record<string, unknown>>(
    `/v3/roles?${query.toString()}&include=space,organization`
  );
  const spaces = new Map<string, string>();
  const organizations = new Map<string, string>();

  for (const space of result.included.spaces ?? []) {
    if (isRecord(space) && typeof space.guid === 'string' && typeof space.name === 'string') {
      spaces.set(space.guid, space.name);
    }
  }

  for (const organization of result.included.organizations ?? []) {
    if (
      isRecord(organization) &&
      typeof organization.guid === 'string' &&
      typeof organization.name === 'string'
    ) {
      organizations.set(organization.guid, organization.name);
    }
  }

  const roles: CfRoleEntry[] = result.resources.map((role) => {
    const spaceGuid = readRelationshipGuid(role, 'space');
    const organizationGuid = readRelationshipGuid(role, 'organization');

    return {
      guid: readString(role, 'guid'),
      type: readString(role, 'type') ?? 'unknown',
      space: spaceGuid ? spaces.get(spaceGuid) : undefined,
      organization: organizationGuid ? organizations.get(organizationGuid) : undefined,
    };
  });

  return { user: userName ?? userId, roles };
}

/** Predicts which checks will be skipped based on the user's roles. */
export function analyzeRoles(summary: CfRoleSummary): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const types = new Set(summary.roles.map((role) => role.type));
  const hasDeveloper = types.has('space_developer');
  const hasManager = types.has('space_manager') || types.has('organization_manager');
  const hasAdmin = types.has('admin') || types.has('admin_read_only');

  if (summary.roles.length === 0) {
    findings.push(
      finding('warn', 'cf.whoami.no-roles', 'No Cloud Foundry roles', {
        cause: 'No roles were returned for the current user.',
        fix: 'Ask for a SpaceAuditor role at minimum; env and binding details need SpaceDeveloper.',
        requires: 'SpaceAuditor',
      })
    );
    return findings;
  }

  findings.push(
    finding('info', 'cf.whoami.roles', 'Cloud Foundry roles', {
      cause: `${summary.roles.length} role assignment(s) were found.`,
      evidence: {
        types: [...types].sort(),
        roles: summary.roles.map((role) => ({
          type: role.type,
          space: role.space,
          organization: role.organization,
        })),
      },
    })
  );

  if (!hasDeveloper && !hasManager && !hasAdmin) {
    findings.push(
      finding('info', 'cf.whoami.limited-access', 'Limited read access', {
        cause:
          'The user has no SpaceDeveloper, manager or admin role. Environment, binding details and some stats will be skipped.',
        fix: 'Use a SpaceAuditor for summaries and a SpaceDeveloper for env/binding details.',
        requires: 'SpaceDeveloper',
        evidence: { types: [...types].sort() },
        next: ['btp-health-check cf target'],
      })
    );
  }

  return findings;
}
