import { collectCfSnapshot, normalizeSnapshot } from '../../src/drift/cf';
import { compareSnapshots, hasUnexpectedDrift } from '../../src/drift/compare';
import { renderDriftReport } from '../../src/drift/render';
import type { CfSnapshot } from '../../src/drift/types';
import { appApiResponses, createCfRunner, SPACE_GUID, TARGET } from '../helpers/cf-api';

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
  appState: 'STARTED',
  sshEnabled: false,
  nodeEnv: 'production',
  nodeOptions: '--max-old-space-size=384',
  healthChecks: { web: { type: 'http', endpoint: '/health', invocationTimeout: 10 } },
  envGroups: { running: ['GLOBAL'], staging: [] },
  nodeVersion: { major: 22, source: 'droplet.buildpacks.detect_output' },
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
  appState: 'STOPPED',
  sshEnabled: true,
  nodeEnv: 'development',
  nodeOptions: '--max-old-space-size=768',
  healthChecks: { web: { type: 'process' } },
  envGroups: { running: ['GLOBAL', 'QA_ONLY'], staging: [] },
  nodeVersion: { major: 20, source: 'droplet.buildpacks.detect_output' },
  destinations: [
    { name: 'S4', properties: { URL: 'https://qa', Password: '‹redacted:b›' } },
    { name: 'NEW', properties: { URL: 'https://new' } },
  ],
};

describe('CF snapshot collection', () => {
  it('collects and redacts a snapshot through the v3 API', async () => {
    const snapshot = await collectCfSnapshot('demo', {
      runner: createCfRunner(appApiResponses()),
      target: TARGET,
      collectedAt: '2026-01-01T00:00:00.000Z',
      destinations: [{ name: 'S4', properties: { URL: 'https://s4', Password: 'secret' } }],
    });

    expect(snapshot).toMatchObject({
      app: 'demo',
      space: 'space',
      org: 'org',
      routes: ['demo.example.com'],
      stack: 'cflinuxfs4',
      buildpacks: ['nodejs_buildpack'],
      collectedAt: '2026-01-01T00:00:00.000Z',
      appState: 'STARTED',
      sshEnabled: false,
      nodeEnv: 'production',
      envGroups: { running: ['GLOBAL'], staging: ['STAGE'] },
      nodeVersion: { major: 22, source: 'droplet.buildpacks.detect_output' },
    });
    expect(snapshot.env.LOG_LEVEL).toBe('debug');
    expect(snapshot.env.DB_PASSWORD).toContain('redacted');
    expect(snapshot.env.NODE_OPTIONS).toBe('--max-old-space-size=256');
    expect(snapshot.destinations?.[0]?.properties.URL).toBe('https://s4');
    expect(snapshot.destinations?.[0]?.properties.Password).toContain('redacted');
    expect(snapshot.bindings).toEqual([
      {
        name: 'db',
        type: 'app',
        service: 'db-instance',
        plan: 'hdi-shared',
        tags: ['database'],
      },
    ]);
    expect(snapshot.processes[0]).toMatchObject({
      type: 'web',
      memoryMb: 512,
      instances: 1,
      healthCheck: { type: 'http', endpoint: '/health', invocationTimeout: 10 },
    });
  });

  it('F1/F7: bindings use the corrected endpoint and fields[service_plan]', async () => {
    const snapshot = await collectCfSnapshot('demo', {
      runner: createCfRunner(appApiResponses()),
      target: TARGET,
    });

    expect(snapshot.bindings).toHaveLength(1);
    expect(snapshot.bindings[0]?.plan).toBe('hdi-shared');
  });

  it('fails when the app is not found', async () => {
    const runner = createCfRunner(
      new Map([
        [`curl /v3/apps?names=demo&per_page=2&space_guids=${SPACE_GUID}`, { resources: [] }],
      ])
    );

    await expect(collectCfSnapshot('demo', { runner, target: TARGET })).rejects.toThrow(
      /not found/
    );
  });

  it('F9: snapshot includes runtime, health-check and env-group fields', () => {
    const snapshot = normalizeSnapshot({
      app: 'x',
      appState: 'STARTED',
      sshEnabled: true,
      nodeEnv: 'production',
      nodeOptions: '--max-old-space-size=256',
      healthChecks: { web: { type: 'http', invocationTimeout: 10 } },
      envGroups: { running: ['GLOBAL'] },
      nodeVersion: { major: 22 },
    });

    expect(snapshot).toMatchObject({
      appState: 'STARTED',
      sshEnabled: true,
      nodeEnv: 'production',
      nodeOptions: '--max-old-space-size=256',
      healthChecks: { web: { type: 'http', invocationTimeout: 10 } },
      envGroups: { running: ['GLOBAL'] },
      nodeVersion: { major: 22 },
    });
  });

  it('validates snapshot input and preserves the new fields', () => {
    expect(() => normalizeSnapshot(null)).toThrow(/object/);
    expect(() => normalizeSnapshot({})).toThrow(/app/);
    expect(
      normalizeSnapshot({
        app: 'x',
        appState: 'STARTED',
        sshEnabled: true,
        nodeEnv: 'production',
        nodeOptions: '--max-old-space-size=256',
        healthChecks: { web: { type: 'http', invocationTimeout: 10 } },
        envGroups: { running: ['GLOBAL'] },
        nodeVersion: { major: 22 },
      })
    ).toMatchObject({
      app: 'x',
      appState: 'STARTED',
      sshEnabled: true,
      nodeEnv: 'production',
      nodeOptions: '--max-old-space-size=256',
      healthChecks: { web: { type: 'http', invocationTimeout: 10 } },
      envGroups: { running: ['GLOBAL'] },
      nodeVersion: { major: 22 },
      env: {},
      bindings: [],
      routes: [],
      processes: [],
    });
  });
});

describe('CF drift comparison', () => {
  it('reports env, binding, route, process, buildpack, runtime and destination drift', () => {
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
        'appState',
        'sshEnabled',
        'nodeEnv',
        'nodeOptions',
        'healthChecks.web.type',
        'healthChecks.web.endpoint',
        'healthChecks.web.invocationTimeout',
        'envGroups.running.QA_ONLY',
        'nodeVersion.major',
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
        { path: 'appState' },
        { path: 'sshEnabled' },
        { path: 'nodeEnv' },
        { path: 'nodeOptions' },
        { path: 'healthChecks.**' },
        { path: 'envGroups.**' },
        { path: 'nodeVersion.**' },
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
