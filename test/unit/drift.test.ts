import { collectCfSnapshot, normalizeSnapshot } from '../../src/drift/cf';
import { compareSnapshots, hasUnexpectedDrift } from '../../src/drift/compare';
import { renderDriftReport } from '../../src/drift/render';
import type { CfRunner, CfSnapshot } from '../../src/drift/types';

const LEFT: CfSnapshot = {
  schemaVersion: 1,
  app: 'demo-dev',
  env: { LOG_LEVEL: 'debug', DB_PASSWORD: '‹redacted:aaa›', REMOVED: 'x' },
  bindings: [
    { name: 'db', type: 'app', plan: 'hdi-shared' },
    { name: 'old', type: 'app' },
  ],
  routes: ['demo-dev.example.com', 'old.example.com'],
  processes: [{ type: 'web', instances: 1, memoryMb: 512, diskMb: 1024 }],
  buildpacks: ['nodejs_buildpack'],
  stack: 'cflinuxfs4',
  destinations: [{ name: 'S4', properties: { URL: 'https://dev', Password: '‹redacted:a›' } }],
};

const RIGHT: CfSnapshot = {
  ...LEFT,
  app: 'demo-qa',
  env: { LOG_LEVEL: 'info', DB_PASSWORD: '‹redacted:bbb›', ADDED: 'y' },
  bindings: [
    { name: 'db', type: 'app', plan: 'hdi-shared' },
    { name: 'new', type: 'app' },
  ],
  routes: ['demo-qa.example.com'],
  processes: [{ type: 'web', instances: 2, memoryMb: 1024, diskMb: 1024 }],
  buildpacks: ['nodejs_buildpack', 'binary_buildpack'],
  stack: 'cflinuxfs4',
  destinations: [
    { name: 'S4', properties: { URL: 'https://qa', Password: '‹redacted:b›' } },
    { name: 'NEW', properties: { URL: 'https://new' } },
  ],
};

describe('CF snapshot collection', () => {
  const responses = new Map<string, unknown>([
    ['app demo --guid', 'app-guid\n'],
    [
      'curl /v3/apps/app-guid',
      { name: 'demo', relationships: { space: { data: { guid: 'space-guid' } } } },
    ],
    [
      'curl /v3/spaces/space-guid?include=organization',
      { name: 'dev', included: { organizations: [{ name: 'org' }] } },
    ],
    [
      'curl /v3/apps/app-guid/env',
      {
        environment_variables: { LOG_LEVEL: 'debug', DB_PASSWORD: 'secret' },
      },
    ],
    [
      'curl /v3/apps/app-guid/processes',
      {
        resources: [
          {
            type: 'web',
            instances: 1,
            memory_in_mb: 512,
            disk_in_mb: 1024,
            command: 'npm start',
          },
        ],
      },
    ],
    ['curl /v3/apps/app-guid/routes', { resources: [{ url: 'demo.example.com' }] }],
    [
      'curl /v3/apps/app-guid/service_bindings',
      {
        resources: [
          {
            name: 'db',
            type: 'app',
            relationships: { service_instance: { data: { guid: 'si-guid' } } },
          },
        ],
      },
    ],
    [
      'curl /v3/service_instances/si-guid?include=service_plan',
      { included: { service_plans: [{ name: 'hdi-shared' }] } },
    ],
    [
      'curl /v3/apps/app-guid/droplets?current=true',
      {
        resources: [
          {
            buildpacks: [{ name: 'nodejs_buildpack' }],
            stack: 'cflinuxfs4',
          },
        ],
      },
    ],
  ]);

  const runner: CfRunner = (args) => {
    const key = args.join(' ');
    const value = responses.get(key);

    if (value === undefined) {
      throw new Error(`unexpected cf command: ${key}`);
    }

    return typeof value === 'string' ? value : JSON.stringify(value);
  };

  it('collects and redacts a snapshot through cf curl', () => {
    const snapshot = collectCfSnapshot('demo', {
      runner,
      collectedAt: '2026-01-01T00:00:00.000Z',
      destinations: [{ name: 'S4', properties: { URL: 'https://s4', Password: 'secret' } }],
    });

    expect(snapshot).toMatchObject({
      app: 'demo',
      space: 'dev',
      org: 'org',
      routes: ['demo.example.com'],
      stack: 'cflinuxfs4',
      buildpacks: ['nodejs_buildpack'],
      collectedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(snapshot.env.LOG_LEVEL).toBe('debug');
    expect(snapshot.env.DB_PASSWORD).toContain('redacted');
    expect(snapshot.destinations?.[0]?.properties.URL).toBe('https://s4');
    expect(snapshot.destinations?.[0]?.properties.Password).toContain('redacted');
    expect(snapshot.bindings).toEqual([{ name: 'db', type: 'app', plan: 'hdi-shared' }]);
    expect(snapshot.processes[0]).toMatchObject({ type: 'web', memoryMb: 512, instances: 1 });
  });

  it('fails when the app GUID cannot be resolved', () => {
    expect(() => collectCfSnapshot('demo', { runner: () => '' })).toThrow(/GUID/);
  });

  it('validates snapshot input', () => {
    expect(() => normalizeSnapshot(null)).toThrow(/object/);
    expect(() => normalizeSnapshot({})).toThrow(/app/);
    expect(normalizeSnapshot({ app: 'x' })).toMatchObject({
      app: 'x',
      env: {},
      bindings: [],
      routes: [],
      processes: [],
    });
  });
});

describe('CF drift comparison', () => {
  it('reports env, binding, route, process, buildpack and destination drift', () => {
    const report = compareSnapshots(LEFT, RIGHT);
    const paths = report.findings.map((finding) => finding.path);

    expect(paths).toEqual(
      expect.arrayContaining([
        'env.LOG_LEVEL',
        'env.ADDED',
        'env.REMOVED',
        'env.DB_PASSWORD',
        'bindings.old',
        'bindings.new',
        'routes.old.example.com',
        'routes.demo-qa.example.com',
        'processes.web.instances',
        'processes.web.memoryMb',
        'buildpacks',
        'destinations.S4.URL',
        'destinations.NEW',
      ])
    );
    expect(report.summary.unexpected).toBeGreaterThan(0);
    expect(hasUnexpectedDrift(report)).toBe(true);
  });

  it('marks expected differences and ignores them for failure decisions', () => {
    const report = compareSnapshots(LEFT, RIGHT, {
      expected: [
        { path: 'env.**', reason: 'environment-specific' },
        { path: 'routes.**' },
        { path: 'buildpacks' },
        { path: 'destinations.**' },
        { path: 'processes.web.**' },
        { path: 'bindings.**' },
      ],
    });

    expect(report.summary.expected).toBe(report.summary.total);
    expect(hasUnexpectedDrift(report)).toBe(false);
  });

  it('reports no drift for equal snapshots', () => {
    const report = compareSnapshots(LEFT, LEFT);

    expect(report.findings).toEqual([]);
    expect(hasUnexpectedDrift(report)).toBe(false);
  });

  it('renders text, JSON, Markdown and HTML', () => {
    const report = compareSnapshots(LEFT, RIGHT, { ignore: [{ path: 'env.**' }] });

    expect(renderDriftReport(report, 'text')).toContain('CF drift');
    expect(JSON.parse(renderDriftReport(report, 'json'))).toMatchObject({ tool: 'cf-env-drift' });
    expect(renderDriftReport(report, 'markdown')).toContain('Cloud Foundry drift report');
    expect(renderDriftReport(report, 'html')).toContain('<!doctype html>');
    expect(renderDriftReport(compareSnapshots(LEFT, LEFT), 'text')).toContain('No drift detected');
  });
});
