import { diagnoseDestination } from '../../src/destination/diagnose';
import { decodeJwt, inspectJwt } from '../../src/destination/jwt';
import { explainError, KNOWLEDGE_BASE } from '../../src/destination/knowledge';
import { renderDestinationReport } from '../../src/destination/render';
import {
  credentialValue,
  findConnectivityBinding,
  findDestinationBinding,
  findService,
  findXsuaaBinding,
  parseBindingSource,
} from '../../src/destination/sources';
import type { BindingCollection, DestinationReport } from '../../src/destination/types';
import { inspect } from 'node:util';

function jwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.signature`;
}

const BINDINGS: BindingCollection = {
  sources: ['test'],
  services: {
    destination: [
      {
        name: 'dest-svc',
        label: 'destination',
        credentials: {
          url: 'https://destination.example.com',
          clientid: 'dest-client',
          clientsecret: 'dest-secret',
          identityzone: 'zone-1',
        },
      },
    ],
    connectivity: [
      {
        name: 'connectivity-svc',
        label: 'connectivity',
        credentials: { onpremise_proxy_host: 'proxy', onpremise_proxy_port: '20003' },
      },
    ],
    xsuaa: [
      {
        name: 'xsuaa-svc',
        label: 'xsuaa',
        credentials: { clientid: 'xsuaa-client', identityzone: 'zone-1' },
      },
    ],
  },
};

const DESTINATION_CONFIG = {
  destinationConfiguration: {
    Name: 'S4_BP',
    Type: 'HTTP',
    URL: 'https://s4.example.com/sap/opu/odata/sap/API',
    Authentication: 'BasicAuthentication',
    ProxyType: 'Internet',
    User: 'user',
    Password: 'password',
    'sap-client': '100',
  },
  authTokens: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fetchFor(
  destination: unknown = DESTINATION_CONFIG,
  options: { probeStatus?: number; authTokenError?: boolean } = {}
): jest.Mock {
  return jest.fn(async (input: string | URL | Request) => {
    const url = String(input);

    if (url.includes('/oauth/token')) {
      return jsonResponse({ access_token: 'destination-token', token_type: 'bearer' });
    }

    if (url.includes('/destination-configuration/')) {
      const body = options.authTokenError
        ? {
            ...(destination as Record<string, unknown>),
            authTokens: [
              { type: 'Bearer', error: 'Unable to fetch SAML assertion: user not found' },
            ],
          }
        : destination;
      return jsonResponse(body);
    }

    return jsonResponse({ ok: true }, options.probeStatus ?? 200);
  });
}

describe('destination bindings', () => {
  it('parses VCAP_SERVICES and service keys', () => {
    const vcap = parseBindingSource(
      JSON.stringify({
        VCAP_SERVICES: {
          destination: [
            {
              name: 'dest',
              label: 'destination',
              plan: 'lite',
              tags: ['destination'],
              credentials: { url: 'https://dest' },
            },
          ],
        },
      })
    );
    const key = parseBindingSource(
      JSON.stringify({
        label: 'destination',
        name: 'key-name',
        credentials: { url: 'https://key' },
      })
    );

    expect(findDestinationBinding(vcap)?.name).toBe('dest');
    expect(findDestinationBinding(key)?.name).toBe('key-name');
    expect(findService(vcap, /destination/)).toBeDefined();
  });

  it('parses CAP requires sections and CF environment text', () => {
    const cds = parseBindingSource(
      JSON.stringify({
        requires: {
          dest: { kind: 'destination', credentials: { url: 'https://cds-dest' } },
          other: { kind: 'xsuaa', '[hybrid]': { credentials: { clientid: 'x' } } },
        },
      })
    );
    const cfEnv = parseBindingSource(
      `System-Provided:\n VCAP_SERVICES: {"destination":[{"name":"cf-dest","credentials":{"url":"https://cf"}}]}`
    );

    expect(findDestinationBinding(cds)?.credentials.url).toBe('https://cds-dest');
    expect(findDestinationBinding(cfEnv)?.name).toBe('cf-dest');
  });

  it('finds connectivity and XSUAA bindings and reads credential values', () => {
    expect(findConnectivityBinding(BINDINGS)?.name).toBe('connectivity-svc');
    expect(findXsuaaBinding(BINDINGS)?.name).toBe('xsuaa-svc');
    expect(credentialValue(BINDINGS.services.destination?.[0]?.credentials, 'url')).toBe(
      'https://destination.example.com'
    );
    expect(credentialValue(undefined, 'url')).toBeUndefined();
  });

  it('rejects malformed sources', () => {
    expect(() => parseBindingSource('not json')).toThrow(/not JSON/);
    expect(parseBindingSource('{}').services).toEqual({});
  });
});

describe('JWT inspection', () => {
  it('decodes a compact JWT', () => {
    const token = jwt({ sub: 'alice', scope: 'read' });

    expect(decodeJwt(token).payload.sub).toBe('alice');
    expect(() => decodeJwt('not-a-jwt')).toThrow(/three/);
  });

  it('reports expired, wrong zone, wrong audience and missing scopes', () => {
    const token = jwt({ exp: 1, zid: 'other', aud: ['someone'], scope: 'read' });
    const inspection = inspectJwt(token, {
      identityZone: 'zone-1',
      clientId: 'client-1',
      requiredScopes: ['write'],
      now: new Date('2026-01-01T00:00:00Z'),
    });

    expect(inspection.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining([
        'jwt-expired',
        'jwt-wrong-zone',
        'jwt-wrong-audience',
        'jwt-missing-scopes',
      ])
    );
  });

  it('warns when exp is missing and accepts valid tokens', () => {
    const noExpiry = inspectJwt(jwt({ zid: 'zone-1' }), { identityZone: 'zone-1' });
    const valid = inspectJwt(
      jwt({ exp: 4102444800, zid: 'zone-1', aud: 'client-1', scope: 'read write' }),
      { identityZone: 'zone-1', clientId: 'client-1', requiredScopes: ['read'] }
    );

    expect(noExpiry.findings[0]?.code).toBe('jwt-no-expiry');
    expect(valid.findings).toEqual([]);
  });

  it('handles malformed JWT payloads', () => {
    const bad = `a.${Buffer.from('not-json').toString('base64url')}.c`;
    const inspection = inspectJwt(bad);

    expect(inspection.findings[0]?.code).toBe('jwt-malformed');
  });
});

describe('knowledge base', () => {
  it('maps common errors to causes and fixes', () => {
    expect(explainError('Unable to fetch SAML assertion: user not found')?.fix).toContain(
      'NameIdFormat'
    );
    expect(explainError('invalid_client')?.cause).toContain('client ID');
    expect(explainError('some unknown error')).toBeUndefined();
  });
});

describe('diagnoseDestination', () => {
  it('passes a healthy Basic destination', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      fetchImpl: fetchFor() as unknown as typeof fetch,
    });

    expect(report.status).toBe('pass');
    expect(report.checks.map((check) => check.id)).toEqual([
      'destination-binding',
      'destination-token',
      'destination-found',
      'destination-properties',
      'user-token',
      'auth-tokens',
      'connectivity',
      'probe',
    ]);
  });

  it('fails when the Destination binding is missing and skips the rest', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: { sources: [], services: {} },
      fetchImpl: fetchFor() as unknown as typeof fetch,
    });

    expect(report.status).toBe('fail');
    expect(report.checks[0]?.status).toBe('fail');
    expect(report.checks.filter((check) => check.status === 'skip')).toHaveLength(7);
  });

  it('surfaces authTokens errors with a knowledge-base fix', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      fetchImpl: fetchFor(undefined, { authTokenError: true }) as unknown as typeof fetch,
    });
    const authTokens = report.checks.find((check) => check.id === 'auth-tokens');

    expect(report.status).toBe('fail');
    expect(authTokens?.status).toBe('fail');
    expect(authTokens?.fix).toContain('NameIdFormat');
  });

  it('fails when a user token is required but expired', async () => {
    const destination = {
      destinationConfiguration: {
        URL: 'https://s4.example.com',
        Authentication: 'OAuth2JWTBearer',
        tokenServiceURL: 'https://token.example.com',
        clientId: 'client',
        clientSecret: 'secret',
      },
    };
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      userToken: jwt({ exp: 1, zid: 'zone-1', aud: 'xsuaa-client' }),
      fetchImpl: fetchFor(destination) as unknown as typeof fetch,
    });
    const userToken = report.checks.find((check) => check.id === 'user-token');

    expect(userToken?.status).toBe('fail');
    expect(userToken?.cause).toContain('expired');
  });

  it('fails on-premise destinations without connectivity', async () => {
    const destination = {
      destinationConfiguration: {
        URL: 'https://s4.example.com',
        Authentication: 'NoAuthentication',
        ProxyType: 'OnPremise',
      },
    };
    const report = await diagnoseDestination('S4_BP', {
      bindings: {
        ...BINDINGS,
        services: { destination: BINDINGS.services.destination ?? [] },
      },
      fetchImpl: fetchFor(destination) as unknown as typeof fetch,
    });

    expect(report.status).toBe('fail');
    expect(report.checks.find((check) => check.id === 'destination-properties')?.status).toBe(
      'fail'
    );
  });

  it('supports offline destination JSON', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      destinationJson: JSON.stringify(DESTINATION_CONFIG),
      offline: true,
    });

    expect(report.status).toBe('pass');
    expect(report.checks.find((check) => check.id === 'destination-token')?.status).toBe('skip');
  });

  it('probes a Basic destination read-only', async () => {
    const fetchImpl = fetchFor();
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      probe: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const probe = report.checks.find((check) => check.id === 'probe');

    expect(probe?.status).toBe('pass');
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining('sap-client=100'),
      expect.objectContaining({ method: 'GET', redirect: 'manual' })
    );
  });

  it('reports a failing probe with a hint', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      probe: true,
      fetchImpl: fetchFor(undefined, { probeStatus: 401 }) as unknown as typeof fetch,
    });
    const probe = report.checks.find((check) => check.id === 'probe');

    expect(probe?.status).toBe('warn');
    expect(probe?.cause).toContain('401');
  });

  it('renders text, JSON and Markdown reports', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      fetchImpl: fetchFor() as unknown as typeof fetch,
    });

    expect(renderDestinationReport(report, 'text')).toContain('Destination health check');
    expect(renderDestinationReport(report, 'markdown')).toContain('| Status | Check |');
    const parsed = JSON.parse(renderDestinationReport(report, 'json')) as DestinationReport;
    expect(parsed.tool).toBe('btp-health-check');
  });

  it('links every knowledge entry to a specific assessment anchor', () => {
    const base =
      'https://github.com/SanjayBabuSP/btp-health-check/blob/main/docs/05-reference/CF_ASSESSMENT.md#';

    for (const entry of KNOWLEDGE_BASE) {
      expect(entry.docs).toMatch(new RegExp(`^${base}destination-(auth|connectivity|mapping)$`));
    }

    expect(new Set(KNOWLEDGE_BASE.map((entry) => entry.docs)).size).toBeGreaterThan(1);
  });

  it('never prints secret values by default', async () => {
    const report = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      probe: true,
      fetchImpl: fetchFor() as unknown as typeof fetch,
    });
    const text = inspect(report, { depth: 10 });

    expect(text).not.toContain('password');
    expect(text).not.toContain('dest-secret');
  });
});
