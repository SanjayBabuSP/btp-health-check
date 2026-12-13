import { classifyLogs, classificationToFinding, LOG_RULES } from '../../src/logs/classify';
import { parseLogLines, sourceFamily } from '../../src/logs/parse';
import { analyzeRtr, parseRtrLines } from '../../src/logs/rtr';
import { createTimeline } from '../../src/cf/timeline';
import { rankRootCauses } from '../../src/cf/doctor';
import type { CfLogLine } from '../../src/cf/types';
import type { ReportFinding } from '../../src/report/types';

const NOW = new Date('2026-11-29T12:00:00.000Z');

function lines(messages: string[], source = 'APP/PROC/WEB/0'): CfLogLine[] {
  return messages.map((message) => ({
    timestamp: '2026-11-29T11:59:00.000Z',
    sourceType: sourceFamily(source),
    sourceInstance: source.split('/').at(-1),
    stream: 'OUT',
    message,
  }));
}

function ids(findings: ReportFinding[]): string[] {
  return findings.map((finding) => finding.id);
}

describe('log parser', () => {
  it('parses every source family and keeps unparseable lines', () => {
    const parsed = parseLogLines(
      [
        '2026-11-29T10:00:00Z [API/0] GET /v3/apps',
        '2026-11-29T10:00:01Z [STG/0] Downloading buildpack',
        '2026-11-29T10:00:02Z [RTR/2] GET demo.example.com /api 200 0.012',
        '2026-11-29T10:00:03Z [LGR/0] Log rate limited',
        '2026-11-29T10:00:04Z [APP/PROC/WEB/1] started',
        '2026-11-29T10:00:05Z [APP/TASK/db-deployer/0] deploying',
        '2026-11-29T10:00:06Z [CELL/0] cell healthy',
        '2026-11-29T10:00:07Z [SSH/0] session opened',
        'not a structured line',
      ].join('\n')
    );

    expect(parsed.map((line) => line.sourceType)).toEqual([
      'API',
      'STG',
      'RTR',
      'LGR',
      'APP/PROC/WEB',
      'APP/TASK/db-deployer',
      'CELL',
      'SSH',
      'UNKNOWN',
    ]);
    expect(parsed[2]?.sourceInstance).toBe('2');
    expect(parsed[8]?.message).toBe('not a structured line');
    expect(sourceFamily('APP/TASK/db-deployer/0')).toBe('APP/TASK/db-deployer');
  });

  it('redacts JWTs and bearer tokens before parsing', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIiwiaWF0IjoxNzAwMDAwMDAwfQ.signature123456';
    const parsed = parseLogLines(
      `2026-11-29T10:00:00Z [APP/PROC/WEB/0] Authorization: Bearer ${jwt}`
    );

    expect(parsed[0]?.message).not.toContain(jwt);
    expect(parsed[0]?.message).toContain('redacted');
  });
});

describe('RTR analysis', () => {
  it('detects 5xx, slow responses and auth bursts', () => {
    const lines = parseLogLines(
      [
        '2026-11-29T10:00:00Z [RTR/0] GET demo.example.com /api/orders?token=x 502 3.5',
        '2026-11-29T10:00:01Z [RTR/1] GET demo.example.com /api/orders 503 2.5 x_cf_routererror=no_endpoints',
        '2026-11-29T10:00:02Z [RTR/2] GET demo.example.com /health 401 0.01',
        '2026-11-29T10:00:03Z [RTR/3] GET demo.example.com /health 403 0.01',
        '2026-11-29T10:00:04Z [RTR/4] GET demo.example.com /health 401 0.01',
      ].join('\n')
    );
    const entries = parseRtrLines(lines);
    const findings = analyzeRtr(entries, { env: 'prod' });

    expect(entries[0]?.path).toBe('/api/orders');
    expect(ids(findings)).toEqual(
      expect.arrayContaining(['logs.rtr-5xx', 'logs.rtr-slow', 'logs.rtr-401-403'])
    );
    expect(findings.find((finding) => finding.id === 'logs.rtr-5xx')?.evidence).toMatchObject({
      count: 2,
      paths: expect.arrayContaining(['/api/orders']),
    });
  });
});

describe('log classifier', () => {
  const positives: Array<[string, string]> = [
    ['logs.oom-container', 'Exited with status 137'],
    ['logs.oom-v8', 'FATAL ERROR: Reached heap limit Allocation failed'],
    ['logs.module-not-found', "Error: Cannot find module 'express'"],
    ['logs.port-binding', 'failed to accept connections'],
    ['logs.econnrefused', 'connect ECONNREFUSED 10.0.0.1:443'],
    ['logs.enotfound', 'getaddrinfo ENOTFOUND db.internal'],
    ['logs.etimedout', 'socket hang up'],
    ['logs.tls', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'],
    ['logs.hana-auth', 'SQL error 10: authentication failed'],
    ['logs.hana-privilege', 'SQL error 258: insufficient privilege'],
    ['logs.hana-unreachable', 'SQL error -10709'],
    ['logs.xsuaa-jwt', 'Invalid JWT: audience not match'],
    ['logs.cap-no-service', 'No service definition found for API_BUSINESS_PARTNER'],
    ['logs.cap-db-missing', 'no such table: BOOKS'],
    ['logs.csrf', 'CSRF token validation failed'],
    ['logs.destination', 'Cloud Connector location ID mismatch'],
    ['logs.unhandled-rejection', 'UnhandledPromiseRejectionWarning'],
    ['logs.log-rate-exceeded', 'app instance exceeded log rate limit'],
  ];

  it.each(positives)('classifies %s', (id, message) => {
    expect(ids(classifyLogs(lines([message])).map(classificationToFinding))).toContain(id);
  });

  it('leaves benign lines unclassified', () => {
    expect(classifyLogs(lines(['server started on port 8080']))).toEqual([]);
  });

  it('delegates destination causes to the knowledge base', () => {
    const finding = classificationToFinding(classifyLogs(lines(['invalid_client']))[0]!);

    expect(finding.id).toBe('logs.destination');
    expect(finding.fix).toContain('clientId');
    expect(finding.docs).toContain('CF_ASSESSMENT.md#destination-auth');
  });

  it('keeps every rule ID in the logs namespace', () => {
    for (const rule of LOG_RULES) {
      expect(rule.id).toMatch(/^logs\./);
    }
  });
});

describe('timeline and doctor ranking', () => {
  it('sorts merged entries and flags a change before a crash', () => {
    const timeline = createTimeline({
      now: NOW,
      sinceHours: 24,
      events: [
        {
          guid: 'e1',
          type: 'audit.app.update',
          createdAt: '2026-11-29T11:45:00Z',
        },
        {
          guid: 'e2',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-29T11:50:00Z',
          data: { exit_status: 137 },
        },
      ],
      builds: [
        { guid: 'b1', state: 'FAILED', createdAt: '2026-11-29T11:40:00Z', error: 'staging' },
      ],
      droplets: [
        { guid: 'd1', stack: 'cflinuxfs4', createdAt: '2026-11-29T10:00:00Z', buildpacks: [] },
      ],
      tasks: [
        { guid: 't1', name: 'db-deployer', state: 'FAILED', createdAt: '2026-11-29T11:30:00Z' },
      ],
      processes: [{ index: 0, state: 'RUNNING', uptimeSeconds: 9000 }],
      logs: lines(['container out of memory']),
    });
    const at = timeline.entries.map((entry) => entry.at);

    expect(at).toEqual([...at].sort());
    expect(ids(timeline.findings)).toContain('cf.timeline.change-before-crash');
    expect(timeline.entries.some((entry) => entry.kind === 'started')).toBe(true);
  });

  it('ranks a correlated OOM above a generic warning', () => {
    const findings: ReportFinding[] = [
      {
        id: 'logs.oom-container',
        title: 'Container OOM',
        status: 'fail',
        cause: 'exit 137',
        evidence: { count: 1, lastAt: '2026-11-29T11:50:00Z' },
        confidence: 'high',
      },
      {
        id: 'app.ssh',
        title: 'SSH enabled',
        status: 'warn',
        cause: 'enabled',
      },
    ];
    const timeline = createTimeline({
      now: NOW,
      events: [
        {
          guid: 'e1',
          type: 'audit.app.update',
          createdAt: '2026-11-29T11:45:00Z',
        },
        {
          guid: 'e2',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-29T11:50:00Z',
        },
      ],
      builds: [],
      droplets: [],
      tasks: [],
    });
    const ranked = rankRootCauses(findings, timeline.entries, undefined, NOW);

    expect(ranked[0]?.id).toBe('logs.oom-container');
    expect(ranked[0]?.confidence).toBe('high');
  });

  it('returns an empty-timeline info finding', () => {
    const timeline = createTimeline({
      now: NOW,
      events: [],
      builds: [],
      droplets: [],
      tasks: [],
    });

    expect(ids(timeline.findings)).toContain('cf.timeline.empty');
  });
});
