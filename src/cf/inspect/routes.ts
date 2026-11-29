import type { CfClient } from '../client';
import { resolveSpaceGuidByName } from '../evidence';
import type { CfSpaceRoute, CfTargetInfo } from '../types';
import type { ReportFinding } from '../../report/types';
import { finding, optionalList, readRelationshipGuid, readString } from './util';

/** Collects routes, domain names and app destinations for a space. */
export async function collectRoutes(
  client: CfClient,
  target: CfTargetInfo,
  spaceName?: string
): Promise<CfSpaceRoute[]> {
  const spaceGuid = await requireSpaceGuid(client, target, spaceName);
  const [routes, apps, domains] = await Promise.all([
    client.list<Record<string, unknown>>(`/v3/routes?space_guids=${spaceGuid}&per_page=5000`),
    optionalList(
      (path) => client.list<Record<string, unknown>>(path),
      `/v3/apps?space_guids=${spaceGuid}&per_page=5000`
    ),
    optionalList((path) => client.list<Record<string, unknown>>(path), '/v3/domains?per_page=5000'),
  ]);
  const appNames = new Map<string, string>();
  const appStates = new Map<string, string | undefined>();

  for (const app of apps) {
    const guid = readString(app, 'guid');
    const name = readString(app, 'name');

    if (guid && name) {
      appNames.set(guid, name);
      appStates.set(guid, readString(app, 'state'));
    }
  }

  const domainNames = new Map<string, string>();

  for (const domain of domains) {
    const guid = readString(domain, 'guid');
    const name = readString(domain, 'name');

    if (guid && name) {
      domainNames.set(guid, name);
    }
  }

  const result: CfSpaceRoute[] = [];

  for (const route of routes.slice(0, 500)) {
    const guid = readString(route, 'guid') ?? 'unknown';
    const destinations = await optionalList(
      (path) => client.list<Record<string, unknown>>(path),
      `/v3/routes/${guid}/destinations`
    );
    const parsedDestinations = destinations.map((destination) => {
      const appGuid = readRelationshipGuid(destination, 'app');
      return {
        appGuid,
        appName: appGuid ? appNames.get(appGuid) : readString(destination, 'app_name'),
        state: appGuid ? appStates.get(appGuid) : undefined,
      };
    });

    result.push({
      guid,
      url: routeUrl(route, domainNames),
      path: readString(route, 'path'),
      destinationCount: parsedDestinations.length,
      destinations: parsedDestinations.map(({ appGuid, appName }) => ({ appGuid, appName })),
      appStates: parsedDestinations.map((destination) => destination.state),
    });
  }

  return result.sort((left, right) => left.url.localeCompare(right.url));
}

/** Analyses routes for unmapped and stopped-app routes. */
export function analyzeRoutes(routes: CfSpaceRoute[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const unmapped = routes.filter((route) => (route.destinationCount ?? 0) === 0);

  if (unmapped.length > 0) {
    findings.push(
      finding('info', 'space.unmapped-routes', 'Unmapped routes', {
        cause: `${unmapped.length} route(s) have no destination: ${unmapped
          .map((route) => route.url)
          .join(', ')}.`,
        fix: 'Delete unused routes or map them to the intended app.',
        evidence: { routes: unmapped.map((route) => route.url) },
      })
    );
  }

  const stopped = routes.filter(
    (route) =>
      (route.destinationCount ?? 0) > 0 &&
      (route.appStates ?? []).length > 0 &&
      (route.appStates ?? []).every((state) => state === 'STOPPED')
  );

  if (stopped.length > 0) {
    findings.push(
      finding('warn', 'cf.routes.stopped-app', 'Routes mapped only to stopped apps', {
        cause: `${stopped.length} route(s) are mapped only to STOPPED apps: ${stopped
          .map((route) => route.url)
          .join(', ')}.`,
        fix: 'Start the mapped app or remap the route.',
        evidence: { routes: stopped.map((route) => route.url) },
        next: ['btp-health-check cf apps'],
      })
    );
  }

  if (routes.length === 0) {
    findings.push(
      finding('info', 'cf.routes.empty', 'No routes', {
        cause: 'The targeted space has no routes.',
      })
    );
  }

  return findings;
}

function routeUrl(route: Record<string, unknown>, domains: Map<string, string>): string {
  const explicit = readString(route, 'url');

  if (explicit) {
    return explicit;
  }

  const host = readString(route, 'host');
  const path = readString(route, 'path') ?? '';
  const domainGuid = readRelationshipGuid(route, 'domain');
  const domain = domainGuid ? domains.get(domainGuid) : undefined;

  if (host && domain) {
    return `${host}.${domain}${path.startsWith('/') ? path : path ? `/${path}` : ''}`;
  }

  return readString(route, 'path') ?? 'unknown';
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
