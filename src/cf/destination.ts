import { findDestinationBinding } from '../destination/sources';
import type { BindingCollection, ServiceBinding } from '../destination/types';
import { credentialValue } from '../destination/sources';
import { isRecord } from '../utils';
import type { CfClient } from './client';
import { resolveApp } from './evidence';
import { resolveSpaceGuidByName } from './evidence';
import type { CfDestinationSummary, CfTargetInfo } from './types';

/** Options for loading credentials from a deployed app. */
export interface AppDestinationOptions {
  spaceName?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  strict?: boolean;
}

/** Loads destination, connectivity and XSUAA credentials from app bindings. */
export async function loadAppBindings(
  client: CfClient,
  target: CfTargetInfo,
  appName: string,
  options: AppDestinationOptions = {}
): Promise<BindingCollection> {
  const spaceGuid =
    options.spaceName && options.spaceName !== target.space
      ? await resolveSpaceGuidByName(client, options.spaceName, target.organizationGuid)
      : target.spaceGuid;
  const app = await resolveApp(client, { ...target, spaceGuid }, appName, options.spaceName);
  const bindings = await client.list<Record<string, unknown>>(
    `/v3/service_credential_bindings?app_guids=${app.guid}&per_page=5000`
  );
  const instances = await readInstances(client, bindings);
  const services: Record<string, ServiceBinding[]> = {};

  for (const binding of bindings) {
    const instanceGuid = readRelationshipGuid(binding, 'service_instance');
    const instance = instanceGuid ? instances.get(instanceGuid) : undefined;
    const name = readString(binding, 'name') ?? instance?.name ?? 'binding';
    const instanceName = instance?.name ?? name;
    const tags = instance?.tags ?? [];

    if (
      !/destination|connectivity|xsuaa|identity|ias/i.test([name, instanceName, ...tags].join(' '))
    ) {
      continue;
    }

    const details = await readBindingDetails(
      client,
      readString(binding, 'guid'),
      instanceName,
      options.strict === true
    );
    const credentials = readCredentials(details);

    if (!credentials) {
      continue;
    }

    const entry: ServiceBinding = {
      name,
      label: instanceName,
      tags,
      plan: undefined,
      credentials,
    };
    services[instanceName] = [...(services[instanceName] ?? []), entry];
  }

  return { services, sources: [`cf-app:${appName}`] };
}

/** Lists destination names and proxy types for a deployed app, best effort. */
export async function loadAppDestinations(
  client: CfClient,
  target: CfTargetInfo,
  appName: string,
  options: AppDestinationOptions = {}
): Promise<CfDestinationSummary[] | undefined> {
  let bindings: BindingCollection;

  try {
    bindings = await loadAppBindings(client, target, appName, options);
  } catch {
    return undefined;
  }

  const destination = findDestinationBinding(bindings);

  if (!destination) {
    return undefined;
  }

  const baseUrl = credentialValue(destination.credentials, 'url', 'uri', 'endpoint');
  const clientId = credentialValue(destination.credentials, 'clientid', 'client_id');
  const clientSecret = credentialValue(destination.credentials, 'clientsecret', 'client_secret');

  if (!baseUrl || !clientId || !clientSecret) {
    return undefined;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10000;

  try {
    const token = await requestToken(baseUrl, clientId, clientSecret, fetchImpl, timeoutMs);

    if (!token) {
      return undefined;
    }

    const response = await fetchImpl(
      `${baseUrl.replace(/\/+$/, '')}/destination-configuration/v1/subaccountDestinations`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!response.ok) {
      return undefined;
    }

    const body: unknown = await response.json().catch(() => undefined);
    const entries = Array.isArray(body)
      ? body
      : isRecord(body) && Array.isArray(body.destinations)
        ? body.destinations
        : [];

    return entries.filter(isRecord).map((entry) => ({
      name: readString(entry, 'Name') ?? readString(entry, 'name') ?? 'unnamed',
      proxyType: readString(entry, 'ProxyType') ?? readString(entry, 'proxyType'),
      authentication: readString(entry, 'Authentication') ?? readString(entry, 'authentication'),
    }));
  } catch {
    return undefined;
  }
}

async function readInstances(
  client: CfClient,
  bindings: Record<string, unknown>[]
): Promise<Map<string, { name: string; tags: string[] }>> {
  const guids = [
    ...new Set(
      bindings
        .map((binding) => readRelationshipGuid(binding, 'service_instance'))
        .filter((guid): guid is string => Boolean(guid))
    ),
  ];

  if (guids.length === 0) {
    return new Map();
  }

  const instances = await client.list<Record<string, unknown>>(
    `/v3/service_instances?guids=${guids.join(',')}&per_page=5000`
  );

  return new Map(
    instances.map((instance) => [
      readString(instance, 'guid') ?? 'unknown',
      {
        name: readString(instance, 'name') ?? 'unnamed',
        tags: Array.isArray(instance.tags) ? instance.tags.map(String) : [],
      },
    ])
  );
}

async function readBindingDetails(
  client: CfClient,
  guid: string | undefined,
  name: string,
  strict: boolean
): Promise<Record<string, unknown> | undefined> {
  if (!guid) {
    return undefined;
  }

  try {
    return await client.get<Record<string, unknown>>(
      `/v3/service_credential_bindings/${guid}/details`
    );
  } catch (error) {
    if (strict) {
      throw new Error(
        `Cannot read the credentials of "${name}". ` +
          'The binding details endpoint requires the SpaceDeveloper role (or a service key). ' +
          (error instanceof Error ? `(${error.message})` : '')
      );
    }

    return undefined;
  }
}

function readCredentials(
  details: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!details) {
    return undefined;
  }

  if (isRecord(details.credentials)) {
    return details.credentials;
  }

  if (isRecord(details.value)) {
    return details.value;
  }

  if (
    ['url', 'uri', 'endpoint', 'clientid', 'client_id', 'clientsecret', 'client_secret'].some(
      (key) => key in details
    )
  ) {
    return details;
  }

  return undefined;
}

async function requestToken(
  baseUrl: string,
  clientId: string,
  clientSecret: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<string | undefined> {
  const url = /\/oauth\/token\/?$/.test(baseUrl)
    ? baseUrl
    : `${baseUrl.replace(/\/+$/, '')}/oauth/token`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    return undefined;
  }

  const body: unknown = await response.json().catch(() => undefined);
  return isRecord(body) && typeof body.access_token === 'string' ? body.access_token : undefined;
}

function readString(value: Record<string, unknown> | undefined, key: string): string | undefined {
  const entry = value?.[key];
  return typeof entry === 'string' && entry.trim() ? entry.trim() : undefined;
}

function readRelationshipGuid(value: Record<string, unknown>, key: string): string | undefined {
  const relationships = isRecord(value.relationships) ? value.relationships : undefined;
  const relationship = isRecord(relationships?.[key]) ? relationships[key] : undefined;
  const data = isRecord(relationship?.data) ? relationship.data : undefined;
  return readString(data, 'guid');
}
