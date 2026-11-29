import { inspectJwt } from './jwt';
import { explainError } from './knowledge';
import {
  credentialValue,
  findConnectivityBinding,
  findDestinationBinding,
  findXsuaaBinding,
  loadBindings,
} from './sources';
import type {
  DestinationAuthToken,
  DestinationCheck,
  DestinationDocument,
  DestinationReport,
  DiagnoseOptions,
  ServiceBinding,
} from './types';
import { errorMessage, isRecord, redactDeep, truncate } from '../utils';

const DESTINATION_NEXT: Record<string, string[]> = {
  'destination-binding': ['btp-health-check destination <name> --source <service-key.json>'],
  'destination-token': ['btp-health-check destination <name> --all --format json'],
  'destination-found': ['btp-health-check destination <name> --all --format json'],
  'destination-properties': ['btp-health-check destination <name> --all --format json'],
  'user-token': ['btp-health-check destination <name> --user-token <jwt.txt> --all'],
  'auth-tokens': ['btp-health-check destination <name> --all --format json'],
  connectivity: ['btp-health-check destination <name> --probe'],
  probe: ['btp-health-check destination <name> --all --format json'],
};

const USER_TOKEN_AUTHS = new Set([
  'OAuth2UserTokenExchange',
  'OAuth2JWTBearer',
  'OAuth2SAMLBearerAssertion',
  'PrincipalPropagation',
]);

/** Runs the read-only Destination diagnosis chain and stops at the first failure. */
export async function diagnoseDestination(
  name: string,
  options: DiagnoseOptions = {}
): Promise<DestinationReport> {
  const bindings = options.bindings ?? (await loadBindings(options.bindingSources));
  const checks: DestinationCheck[] = [];
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15000;
  const destinationBinding = findDestinationBinding(bindings);
  const connectivityBinding = findConnectivityBinding(bindings);
  const xsuaaBinding = findXsuaaBinding(bindings);
  const add = (check: DestinationCheck): boolean => {
    checks.push(check);

    if (check.status === 'fail' && options.all !== true) {
      return false;
    }

    return true;
  };

  if (
    !add(
      checkBinding(
        destinationBinding,
        'destination-binding',
        'Destination service binding',
        'Bind a Destination service instance or use a hybrid profile / service key.'
      )
    )
  ) {
    skipRemaining(checks, 'destination-binding');
    return finalize(name, checks);
  }

  if (options.offline === true) {
    add({
      id: 'destination-token',
      title: 'Destination service token',
      status: 'skip',
      cause: 'Offline mode requested.',
    });
  } else {
    const tokenResult = await getDestinationToken(
      destinationBinding!,
      fetchImpl,
      timeoutMs,
      options.now
    );

    if (!add(tokenResult)) {
      skipRemaining(checks, 'destination-token');
      return finalize(name, checks);
    }
  }

  const documentResult = await loadDestinationDocument(
    name,
    destinationBinding!,
    checks,
    fetchImpl,
    timeoutMs,
    options
  );

  if (!documentResult.document) {
    skipRemaining(checks, documentResult.checkId);
    return finalize(name, checks);
  }

  const document = documentResult.document;
  const authType = document.properties.Authentication ?? 'NoAuthentication';
  const proxyType = document.properties.ProxyType ?? 'Internet';
  const userToken = options.userToken?.trim() || undefined;

  if (!add(checkProperties(document, authType, proxyType, connectivityBinding))) {
    skipRemaining(checks, 'destination-properties');
    return finalize(name, checks);
  }

  if (
    !add(
      checkUserToken(authType, userToken, document, destinationBinding!, xsuaaBinding, options.now)
    )
  ) {
    skipRemaining(checks, 'user-token');
    return finalize(name, checks);
  }

  if (!add(checkAuthTokens(document, authType, options.showSecrets))) {
    skipRemaining(checks, 'auth-tokens');
    return finalize(name, checks);
  }

  if (!add(checkConnectivity(proxyType, connectivityBinding, document))) {
    skipRemaining(checks, 'connectivity');
    return finalize(name, checks);
  }

  add(await probeDestination(document, authType, userToken, options, fetchImpl, timeoutMs));

  return finalize(name, checks);
}

interface DestinationDocumentResult {
  document?: DestinationDocument;
  checkId: string;
}

async function loadDestinationDocument(
  name: string,
  binding: ServiceBinding,
  checks: DestinationCheck[],
  fetchImpl: typeof fetch,
  timeoutMs: number,
  options: DiagnoseOptions
): Promise<DestinationDocumentResult> {
  if (options.destinationJson) {
    try {
      const parsed: unknown = JSON.parse(options.destinationJson);
      const document = parseDestinationDocument(parsed, name);
      checks.push({
        id: 'destination-found',
        title: `Destination "${name}" found`,
        status: 'pass',
        cause: 'Loaded from an offline destination document.',
      });
      return { document, checkId: 'destination-found' };
    } catch (error) {
      checks.push({
        id: 'destination-found',
        title: `Destination "${name}" found`,
        status: 'fail',
        cause: `Cannot parse the destination document: ${errorMessage(error)}`,
      });
      return { checkId: 'destination-found' };
    }
  }

  if (options.offline === true) {
    checks.push({
      id: 'destination-found',
      title: `Destination "${name}" found`,
      status: 'skip',
      cause: 'Offline mode requested and no --destination-json was provided.',
    });
    return { checkId: 'destination-found' };
  }

  const baseUrl = credentialValue(binding.credentials, 'url', 'uri', 'endpoint');
  const token = credentialValue(binding.credentials, 'access_token');

  if (!baseUrl) {
    checks.push({
      id: 'destination-found',
      title: `Destination "${name}" found`,
      status: 'fail',
      cause: 'The Destination service credentials have no url.',
      fix: 'Re-create the service key or re-bind the Destination service instance.',
    });
    return { checkId: 'destination-found' };
  }

  const credentials = binding.credentials;
  const clientId = credentialValue(credentials, 'clientid', 'client_id');
  const clientSecret = credentialValue(credentials, 'clientsecret', 'client_secret');
  const accessToken =
    token ?? (await requestToken(baseUrl, clientId, clientSecret, fetchImpl, timeoutMs)).token;

  if (!accessToken) {
    checks.push({
      id: 'destination-found',
      title: `Destination "${name}" found`,
      status: 'fail',
      cause: 'Could not obtain a token to query the Destination service.',
      fix: 'Check the Destination service client credentials.',
    });
    return { checkId: 'destination-found' };
  }

  const url = `${trimSlash(baseUrl)}/destination-configuration/v1/destinations/${encodeURIComponent(name)}`;
  const response = await safeFetch(fetchImpl, url, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    const knowledge = explainError(text);
    checks.push({
      id: 'destination-found',
      title: `Destination "${name}" found`,
      status: 'fail',
      cause: `Destination service returned ${response.status}: ${truncate(text)}`,
      fix:
        knowledge?.fix ??
        'Check the destination name, the subaccount/instance level and the service binding.',
      docs: knowledge?.docs,
      details: { status: response.status, error: knowledge?.cause },
    });
    return { checkId: 'destination-found' };
  }

  const body: unknown = await response.json().catch(() => undefined);
  const document = parseDestinationDocument(body, name);

  if (!document) {
    checks.push({
      id: 'destination-found',
      title: `Destination "${name}" found`,
      status: 'fail',
      cause: 'The Destination service response has no destinationConfiguration.',
    });
    return { checkId: 'destination-found' };
  }

  checks.push({
    id: 'destination-found',
    title: `Destination "${name}" found`,
    status: 'pass',
    details: { authentication: document.properties.Authentication ?? 'NoAuthentication' },
  });

  return { document, checkId: 'destination-found' };
}

function parseDestinationDocument(
  value: unknown,
  fallbackName: string
): DestinationDocument | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const raw =
    (isRecord(value.destinationConfiguration) && value.destinationConfiguration) ||
    (isRecord(value.destination) && value.destination) ||
    (isRecord(value.destinationConfig) && value.destinationConfig) ||
    (hasDestinationShape(value) ? value : undefined);

  if (!raw) {
    return undefined;
  }

  const properties: Record<string, string> = {};

  for (const [key, entry] of Object.entries(raw)) {
    if (key === 'Name' || key === 'name' || key === 'authTokens') {
      continue;
    }

    if (typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean') {
      properties[key] = String(entry);
    }
  }

  const authTokens = Array.isArray(value.authTokens)
    ? value.authTokens.filter(isRecord).map(readAuthToken)
    : [];

  return {
    name: properties.Name ?? properties.name ?? fallbackName,
    properties,
    authTokens,
    raw,
  };
}

function hasDestinationShape(value: Record<string, unknown>): boolean {
  return ['URL', 'url', 'Name', 'name', 'Authentication', 'Type'].some((key) => key in value);
}

function readAuthToken(value: Record<string, unknown>): DestinationAuthToken {
  return {
    type: typeof value.type === 'string' ? value.type : undefined,
    value: typeof value.value === 'string' ? value.value : undefined,
    error: typeof value.error === 'string' ? value.error : undefined,
    http_status:
      typeof value.http_status === 'number'
        ? value.http_status
        : Number(value.http_status) || undefined,
    expires_in:
      typeof value.expires_in === 'number' || typeof value.expires_in === 'string'
        ? value.expires_in
        : undefined,
  };
}

function checkBinding(
  binding: ServiceBinding | undefined,
  id: string,
  title: string,
  fix: string
): DestinationCheck {
  if (!binding) {
    return {
      id,
      title,
      status: 'fail',
      cause: 'No matching service binding was found.',
      fix,
    };
  }

  return {
    id,
    title,
    status: 'pass',
    details: { binding: binding.name, source: binding.label ?? binding.name },
  };
}

async function getDestinationToken(
  binding: ServiceBinding | undefined,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  _now: Date | undefined
): Promise<DestinationCheck> {
  if (!binding) {
    return {
      id: 'destination-token',
      title: 'Destination service token',
      status: 'skip',
      cause: 'No Destination service binding.',
    };
  }

  const baseUrl = credentialValue(binding.credentials, 'url', 'uri', 'endpoint');
  const clientId = credentialValue(binding.credentials, 'clientid', 'client_id');
  const clientSecret = credentialValue(binding.credentials, 'clientsecret', 'client_secret');

  if (!baseUrl || !clientId || !clientSecret) {
    return {
      id: 'destination-token',
      title: 'Destination service token',
      status: 'fail',
      cause: 'Destination service credentials are missing url, clientid or clientsecret.',
      fix: 'Re-create the service key and bind the instance again.',
    };
  }

  const result = await requestToken(baseUrl, clientId, clientSecret, fetchImpl, timeoutMs);

  if (!result.token) {
    const knowledge = explainError(result.error ?? '');

    return {
      id: 'destination-token',
      title: 'Destination service token',
      status: 'fail',
      cause: result.error ?? 'The token endpoint did not return an access token.',
      fix: knowledge?.fix ?? 'Check the Destination service binding and the token endpoint.',
      docs: knowledge?.docs,
      details: { status: result.status },
    };
  }

  return {
    id: 'destination-token',
    title: 'Destination service token',
    status: 'pass',
    details: { tokenObtained: true },
  };
}

interface TokenResult {
  token?: string;
  status?: number;
  error?: string;
}

async function requestToken(
  baseUrl: string,
  clientId: string | undefined,
  clientSecret: string | undefined,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<TokenResult> {
  if (!clientId || !clientSecret) {
    return { error: 'Missing client credentials for the token endpoint.' };
  }

  const url = /\/oauth\/token\/?$/.test(baseUrl) ? baseUrl : `${trimSlash(baseUrl)}/oauth/token`;
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  const response = await safeFetch(fetchImpl, url, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: body.toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    return { status: response.status, error: `${response.status} ${text}` };
  }

  const data: unknown = await response.json().catch(() => undefined);

  if (isRecord(data) && typeof data.access_token === 'string') {
    return { token: data.access_token, status: response.status };
  }

  return { status: response.status, error: 'The token response has no access_token.' };
}

function checkProperties(
  document: DestinationDocument,
  authType: string,
  proxyType: string,
  connectivity: ServiceBinding | undefined
): DestinationCheck {
  const properties = document.properties;
  const url = properties.URL ?? properties.url;
  const problems: string[] = [];

  if (!url) {
    problems.push('URL is missing.');
  }

  switch (authType) {
    case 'NoAuthentication':
      break;
    case 'BasicAuthentication':
      if (!properties.User && !properties.user) {
        problems.push('BasicAuthentication requires User.');
      }

      if (!properties.Password && !properties.password) {
        problems.push('BasicAuthentication requires Password.');
      }

      break;
    case 'OAuth2ClientCredentials':
      requireProperties(properties, problems, ['tokenServiceURL', 'clientId', 'clientSecret']);
      break;
    case 'OAuth2UserTokenExchange':
    case 'OAuth2JWTBearer':
      requireProperties(properties, problems, ['tokenServiceURL', 'clientId', 'clientSecret']);
      break;
    case 'OAuth2SAMLBearerAssertion':
      requireProperties(properties, problems, ['tokenServiceURL', 'audience']);
      break;
    case 'PrincipalPropagation':
      if (proxyType !== 'OnPremise') {
        problems.push('PrincipalPropagation requires ProxyType=OnPremise.');
      }

      if (!connectivity) {
        problems.push('PrincipalPropagation requires a connectivity binding.');
      }

      break;
    case 'ClientCertificateAuthentication':
      if (!properties.KeyStoreLocation && !properties.Certificate) {
        problems.push('ClientCertificateAuthentication requires KeyStoreLocation or Certificate.');
      }

      break;
    default:
      problems.push(`Unknown authentication type "${authType}".`);
  }

  if (proxyType === 'OnPremise' && !connectivity) {
    problems.push('ProxyType=OnPremise requires a connectivity binding.');
  }

  if (problems.length > 0) {
    return {
      id: 'destination-properties',
      title: 'Destination properties match the authentication type',
      status: 'fail',
      cause: problems.join(' '),
      fix: 'Fix the destination properties listed in the cause.',
      details: {
        authentication: authType,
        proxyType,
        properties: redactDeep(properties),
      },
    };
  }

  return {
    id: 'destination-properties',
    title: 'Destination properties match the authentication type',
    status: 'pass',
    details: { authentication: authType, proxyType },
  };
}

function requireProperties(
  properties: Record<string, string>,
  problems: string[],
  keys: string[]
): void {
  for (const key of keys) {
    if (!properties[key] && !properties[key.charAt(0).toLowerCase() + key.slice(1)]) {
      problems.push(`Missing ${key}.`);
    }
  }
}

function checkUserToken(
  authType: string,
  userToken: string | undefined,
  document: DestinationDocument,
  destinationBinding: ServiceBinding,
  xsuaaBinding: ServiceBinding | undefined,
  now: Date | undefined
): DestinationCheck {
  const required = USER_TOKEN_AUTHS.has(authType);

  if (!userToken && !required) {
    return {
      id: 'user-token',
      title: 'User token',
      status: 'skip',
      cause: 'This authentication type does not require a user token.',
    };
  }

  if (!userToken) {
    return {
      id: 'user-token',
      title: 'User token',
      status: 'fail',
      cause: `Authentication type ${authType} requires a user token.`,
      fix: 'Pass --user-token <jwt-file-or-token> or run the check inside an authenticated request.',
    };
  }

  const identityZone =
    credentialValue(destinationBinding.credentials, 'identityzone', 'identity_zone') ??
    credentialValue(xsuaaBinding?.credentials, 'identityzone', 'identity_zone');
  const clientId =
    document.properties.clientId ??
    document.properties.clientid ??
    credentialValue(xsuaaBinding?.credentials, 'clientid', 'client_id');
  const inspection = inspectJwt(userToken, { identityZone, clientId, now });
  const errors = inspection.findings.filter((finding) => finding.severity === 'error');
  const warnings = inspection.findings.filter((finding) => finding.severity === 'warning');

  if (errors.length > 0) {
    return {
      id: 'user-token',
      title: 'User token',
      status: 'fail',
      cause: errors.map((finding) => finding.message).join(' '),
      fix:
        errors
          .map((finding) => finding.hint)
          .filter(Boolean)
          .join(' ') || undefined,
      details: { claims: redactDeep(inspection.decoded?.payload) },
    };
  }

  return {
    id: 'user-token',
    title: 'User token',
    status: warnings.length > 0 ? 'warn' : 'pass',
    cause: warnings.map((finding) => finding.message).join(' ') || undefined,
    details: { claims: redactDeep(inspection.decoded?.payload) },
  };
}

function checkAuthTokens(
  document: DestinationDocument,
  authType: string,
  showSecrets: boolean | undefined
): DestinationCheck {
  if (document.authTokens.length === 0) {
    if (USER_TOKEN_AUTHS.has(authType)) {
      return {
        id: 'auth-tokens',
        title: 'Destination authTokens',
        status: 'warn',
        cause:
          'The Destination service returned no authTokens for a user-dependent authentication type.',
        fix: 'Verify the destination authentication configuration and that a user token was supplied.',
      };
    }

    return {
      id: 'auth-tokens',
      title: 'Destination authTokens',
      status: 'skip',
      cause: 'The Destination service returned no authTokens.',
    };
  }

  const failed = document.authTokens.filter((token) => token.error);

  if (failed.length > 0) {
    const message = failed.map((token) => token.error).join(' ');
    const knowledge = explainError(message);

    return {
      id: 'auth-tokens',
      title: 'Destination authTokens',
      status: 'fail',
      cause: message,
      fix: knowledge?.fix ?? 'Check the destination authentication configuration and user mapping.',
      docs: knowledge?.docs,
      details: {
        tokens: document.authTokens.map((token) => ({
          type: token.type,
          http_status: token.http_status,
          error: token.error,
          value: token.value ? (showSecrets ? token.value : '‹redacted›') : undefined,
        })),
        explanation: knowledge?.cause,
      },
    };
  }

  return {
    id: 'auth-tokens',
    title: 'Destination authTokens',
    status: 'pass',
    details: {
      count: document.authTokens.length,
      types: document.authTokens.map((token) => token.type).filter(Boolean),
    },
  };
}

function checkConnectivity(
  proxyType: string,
  connectivity: ServiceBinding | undefined,
  document: DestinationDocument
): DestinationCheck {
  if (proxyType !== 'OnPremise') {
    return {
      id: 'connectivity',
      title: 'Cloud Connector connectivity',
      status: 'pass',
      cause: 'ProxyType is Internet; no connectivity binding is required.',
    };
  }

  if (!connectivity) {
    return {
      id: 'connectivity',
      title: 'Cloud Connector connectivity',
      status: 'fail',
      cause: 'ProxyType is OnPremise but no connectivity binding was found.',
      fix: 'Bind a Connectivity service instance and deploy the app with it.',
    };
  }

  const proxyHost = credentialValue(
    connectivity.credentials,
    'onpremise_proxy_host',
    'onpremise_proxy_http_host'
  );
  const proxyPort = credentialValue(
    connectivity.credentials,
    'onpremise_proxy_port',
    'onpremise_proxy_http_port'
  );
  const locationId = document.properties.CloudConnectorLocationId;

  if (!proxyHost || !proxyPort) {
    return {
      id: 'connectivity',
      title: 'Cloud Connector connectivity',
      status: 'warn',
      cause: 'The connectivity binding has no on-premise proxy host or port.',
      fix: 'Re-create the connectivity service key or use the standard connectivity binding.',
    };
  }

  return {
    id: 'connectivity',
    title: 'Cloud Connector connectivity',
    status: 'pass',
    cause: locationId
      ? `Cloud Connector location "${locationId}" is configured.`
      : 'No CloudConnectorLocationId is set; the default location is used.',
    details: {
      binding: connectivity.name,
      locationId: locationId ?? 'default',
    },
  };
}

async function probeDestination(
  document: DestinationDocument,
  authType: string,
  userToken: string | undefined,
  options: DiagnoseOptions,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<DestinationCheck> {
  if (options.probe !== true) {
    return {
      id: 'probe',
      title: 'Destination probe',
      status: 'skip',
      cause: 'Probe is opt-in. Pass --probe to make a read-only request.',
    };
  }

  const rawUrl = document.properties.URL ?? document.properties.url;

  if (!rawUrl) {
    return {
      id: 'probe',
      title: 'Destination probe',
      status: 'fail',
      cause: 'The destination has no URL to probe.',
    };
  }

  const authResult = await resolveProbeAuth(document, authType, userToken, fetchImpl, timeoutMs);

  if (authResult.error) {
    return {
      id: 'probe',
      title: 'Destination probe',
      status: 'fail',
      cause: authResult.error,
      fix: authResult.fix,
    };
  }

  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch (error) {
    return {
      id: 'probe',
      title: 'Destination probe',
      status: 'fail',
      cause: `The destination URL is not absolute: ${errorMessage(error)}`,
      fix: 'Set an absolute https:// URL on the destination.',
    };
  }

  const sapClient = document.properties['sap-client'] ?? document.properties.sapClient;

  if (sapClient && !url.searchParams.has('sap-client')) {
    url.searchParams.set('sap-client', sapClient);
  }

  const response = await safeFetch(fetchImpl, url.toString(), {
    method: options.probeMethod ?? 'GET',
    headers: authResult.headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((error: unknown) => {
    const message = errorMessage(error);

    return {
      ok: false,
      status: 0,
      statusText: message,
      text: async () => message,
      json: async () => undefined,
    };
  });

  if (response.status >= 200 && response.status < 300) {
    return {
      id: 'probe',
      title: 'Destination probe',
      status: 'pass',
      details: { status: response.status, method: options.probeMethod ?? 'GET' },
    };
  }

  const text = await response.text().catch(() => '');
  const knowledge = explainError(`${response.status} ${text}`);
  const status = response.status === 0 ? 'fail' : response.status >= 500 ? 'fail' : 'warn';

  return {
    id: 'probe',
    title: 'Destination probe',
    status,
    cause: `Probe returned ${response.status || 'no status'}${text ? `: ${truncate(text)}` : ''}`,
    fix: knowledge?.fix ?? 'Check the destination URL, authentication and backend authorization.',
    docs: knowledge?.docs,
    details: { status: response.status, explanation: knowledge?.cause },
  };
}

interface ProbeAuth {
  headers: Record<string, string>;
  error?: string;
  fix?: string;
}

async function resolveProbeAuth(
  document: DestinationDocument,
  authType: string,
  userToken: string | undefined,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<ProbeAuth> {
  const properties = document.properties;
  const headers: Record<string, string> = { accept: 'application/json' };

  switch (authType) {
    case 'NoAuthentication':
      return { headers };
    case 'BasicAuthentication': {
      const user = properties.User ?? properties.user;
      const password = properties.Password ?? properties.password;

      if (!user || !password) {
        return {
          headers,
          error: 'BasicAuthentication requires User and Password.',
          fix: 'Fix the destination credentials.',
        };
      }

      headers.authorization = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
      return { headers };
    }
    case 'OAuth2ClientCredentials': {
      const tokenUrl = properties.tokenServiceURL;
      const clientId = properties.clientId;
      const clientSecret = properties.clientSecret;

      if (!tokenUrl || !clientId || !clientSecret) {
        return {
          headers,
          error: 'OAuth2ClientCredentials needs tokenServiceURL, clientId and clientSecret.',
          fix: 'Fix the destination OAuth properties.',
        };
      }

      const result = await requestToken(tokenUrl, clientId, clientSecret, fetchImpl, timeoutMs);

      if (!result.token) {
        return { headers, error: result.error ?? 'Could not obtain a probe token.' };
      }

      headers.authorization = `Bearer ${result.token}`;
      return { headers };
    }
    case 'OAuth2UserTokenExchange':
    case 'OAuth2JWTBearer':
    case 'OAuth2SAMLBearerAssertion':
    case 'PrincipalPropagation': {
      const token =
        document.authTokens.find((entry) => entry.value && !entry.error)?.value ?? userToken;

      if (!token) {
        return {
          headers,
          error: 'The probe needs an authToken or user token for this authentication type.',
          fix: 'Pass --user-token or let the Destination service return authTokens.',
        };
      }

      headers.authorization = `Bearer ${token}`;
      return { headers };
    }
    default:
      return {
        headers,
        error: `Probe does not support authentication type ${authType}.`,
        fix: 'Use --all with static checks, or probe with a supported authentication type.',
      };
  }
}

interface HttpResponseLike {
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

async function safeFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit
): Promise<HttpResponseLike> {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    const message = errorMessage(error);
    return {
      ok: false,
      status: 0,
      statusText: message,
      text: async () => message,
      json: async () => undefined,
    };
  }
}

function skipRemaining(checks: DestinationCheck[], afterId: string): void {
  const ids = [
    'destination-binding',
    'destination-token',
    'destination-found',
    'destination-properties',
    'user-token',
    'auth-tokens',
    'connectivity',
    'probe',
  ];
  const titles: Record<string, string> = {
    'destination-binding': 'Destination service binding',
    'destination-token': 'Destination service token',
    'destination-found': 'Destination found',
    'destination-properties': 'Destination properties match the authentication type',
    'user-token': 'User token',
    'auth-tokens': 'Destination authTokens',
    connectivity: 'Cloud Connector connectivity',
    probe: 'Destination probe',
  };
  const index = ids.indexOf(afterId);

  for (const id of ids.slice(index + 1)) {
    if (!checks.some((check) => check.id === id)) {
      checks.push({
        id,
        title: titles[id] ?? id,
        status: 'skip',
        cause: 'Skipped because an earlier check failed.',
      });
    }
  }
}

function finalize(name: string, checks: DestinationCheck[]): DestinationReport {
  const summary = { pass: 0, warn: 0, fail: 0, skip: 0, total: checks.length };

  for (const check of checks) {
    summary[check.status] += 1;
    check.evidence ??= check.details;
    check.next = DESTINATION_NEXT[check.id]?.map((entry) => entry.replaceAll('<name>', name));
  }

  return {
    tool: 'btp-health-check',
    generatedAt: new Date().toISOString(),
    destination: name,
    status: summary.fail > 0 ? 'fail' : summary.warn > 0 ? 'warn' : 'pass',
    checks,
    summary,
  };
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}
