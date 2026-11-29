import { assessApp, assessSpace } from '../../src/cf/assess';
import type {
  CfAppEvidence,
  CfProcessResource,
  CfProcessStats,
  CfSpaceEvidence,
} from '../../src/cf/types';
import { TARGET } from '../helpers/cf-api';

const MB = 1024 ** 2;

const WEB: CfProcessResource = {
  guid: 'proc-guid',
  appGuid: 'app-guid',
  type: 'web',
  instances: 2,
  memoryInMb: 1024,
  diskInMb: 2048,
  command: 'node --max-old-space-size=384 server.js',
  healthCheck: {
    type: 'http',
    endpoint: '/health',
    invocationTimeout: 10,
  },
};

const STATS: CfProcessStats = {
  processType: 'web',
  index: 0,
  state: 'RUNNING',
  memBytes: 400 * MB,
  memQuotaBytes: 1024 * MB,
  diskBytes: 500 * MB,
  diskQuotaBytes: 2048 * MB,
  uptimeSeconds: 9000,
};

function appEvidence(overrides: Partial<CfAppEvidence> = {}): CfAppEvidence {
  const base: CfAppEvidence = {
    target: TARGET,
    app: { guid: 'app-guid', name: 'demo', state: 'STARTED' },
    env: {
      available: true,
      variables: { NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=384' },
      stagingNames: [],
      runningNames: [],
      stagingSelected: {},
      runningSelected: {},
      systemNames: ['VCAP_SERVICES'],
    },
    processes: [WEB],
    processDetails: { web: WEB },
    stats: { web: [STATS] },
    routes: [{ guid: 'route-guid', url: 'demo.example.com' }],
    bindings: [
      {
        guid: 'b-xsuaa',
        name: 'xsuaa',
        type: 'app',
        serviceInstanceGuid: 'si-xsuaa',
        serviceInstanceName: 'my-xsuaa',
        tags: ['xsuaa'],
      },
      {
        guid: 'b-dest',
        name: 'dest',
        type: 'app',
        serviceInstanceGuid: 'si-dest',
        serviceInstanceName: 'my-destination',
        tags: ['destination'],
      },
      {
        guid: 'b-conn',
        name: 'conn',
        type: 'app',
        serviceInstanceGuid: 'si-conn',
        serviceInstanceName: 'my-connectivity',
        tags: ['connectivity'],
      },
    ],
    serviceInstances: [
      {
        guid: 'si-xsuaa',
        name: 'my-xsuaa',
        tags: ['xsuaa'],
        lastOperation: { state: 'succeeded' },
      },
      {
        guid: 'si-dest',
        name: 'my-destination',
        tags: ['destination'],
        lastOperation: { state: 'succeeded' },
      },
      {
        guid: 'si-conn',
        name: 'my-connectivity',
        tags: ['connectivity'],
        lastOperation: { state: 'succeeded' },
      },
    ],
    sshEnabled: false,
    droplet: {
      stack: 'cflinuxfs4',
      buildpacks: [{ name: 'nodejs_buildpack', detectOutput: 'nodejs 24.11.0' }],
    },
    crashEvents: [],
    deployment: {
      guid: 'dep-guid',
      statusValue: 'FINALIZED',
      statusReason: 'DEPLOYED',
      updatedAt: '2026-11-27T00:00:00Z',
    },
    envGroups: { running: { names: ['GLOBAL'] }, staging: { names: [] } },
  };

  return { ...base, ...overrides };
}

function spaceEvidence(overrides: Partial<CfSpaceEvidence> = {}): CfSpaceEvidence {
  const base: CfSpaceEvidence = {
    target: TARGET,
    space: { guid: 'space-guid', name: 'space' },
    apps: [
      { guid: 'a1', name: 'app1', state: 'STARTED' },
      { guid: 'a2', name: 'app2', state: 'STARTED' },
    ],
    processes: [
      {
        guid: 'p1',
        appGuid: 'a1',
        type: 'web',
        instances: 2,
        memoryInMb: 1024,
        diskInMb: 2048,
      },
      {
        guid: 'p2',
        appGuid: 'a2',
        type: 'web',
        instances: 2,
        memoryInMb: 512,
        diskInMb: 1024,
      },
    ],
    serviceInstances: [
      { guid: 'si1', name: 'db', tags: [], lastOperation: { state: 'succeeded' } },
      { guid: 'si2', name: 'orphan', tags: [], lastOperation: { state: 'succeeded' } },
    ],
    bindings: [{ guid: 'b1', name: 'db', type: 'app', serviceInstanceGuid: 'si1', tags: [] }],
    routes: [
      { guid: 'r1', url: 'app1.example.com', destinationCount: 1 },
      { guid: 'r2', url: 'unused.example.com', destinationCount: 0 },
    ],
    droplets: {
      a1: { stack: 'cflinuxfs4', buildpacks: [{ detectOutput: 'nodejs 24.11.0' }] },
      a2: { stack: 'cflinuxfs4', buildpacks: [{ detectOutput: 'nodejs 24.11.0' }] },
    },
    spaceQuota: { totalMemoryMb: 8192, totalServiceInstances: 10 },
    orgQuota: { totalMemoryMb: 16384 },
  };

  return { ...base, ...overrides };
}

function find(report: Awaited<ReturnType<typeof assessApp>>, id: string): string {
  return report.checks.find((check) => check.id === id)?.status ?? 'missing';
}

describe('app assessment', () => {
  it('passes a healthy app', async () => {
    const report = await assessApp(appEvidence(), { now: new Date('2026-11-28T00:00:00Z') });

    expect(report.status).toBe('pass');
    expect(report.checks.every((check) => check.status !== 'fail')).toBe(true);
  });

  it('marks a stopped app as a failure in prod and a warning elsewhere', async () => {
    const stopped = appEvidence({ app: { guid: 'app-guid', name: 'demo', state: 'STOPPED' } });

    expect(find(await assessApp(stopped, { env: 'prod' }), 'app.state')).toBe('fail');
    expect(find(await assessApp(stopped, { env: 'dev' }), 'app.state')).toBe('warn');
  });

  it('warns on single-instance web processes', async () => {
    const evidence = appEvidence({
      processes: [{ ...WEB, instances: 1 }],
      processDetails: { web: { ...WEB, instances: 1 } },
    });

    expect(find(await assessApp(evidence), 'app.instances-ha')).toBe('warn');
  });

  it('fails crashed instances and restart loops', async () => {
    const crashed = appEvidence({
      stats: { web: [{ ...STATS, state: 'CRASHED' }] },
    });
    const loop = appEvidence({
      stats: { web: [{ ...STATS, uptimeSeconds: 30 }] },
      crashEvents: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-27T23:59:00Z',
          exitStatus: 1,
          reason: 'CRASHED',
        },
      ],
    });

    expect(find(await assessApp(crashed), 'app.instance-health')).toBe('fail');
    expect(find(await assessApp(loop), 'app.instance-health')).toBe('fail');
  });

  it('checks staging, tasks, CPU, log rate, sidecars, readiness and recent changes', async () => {
    const evidence = appEvidence({
      builds: [
        {
          guid: 'build-1',
          state: 'FAILED',
          error: 'staging out of memory',
          createdAt: '2026-11-27T23:00:00Z',
        },
      ],
      tasks: [
        {
          guid: 'task-1',
          name: 'db-deployer',
          state: 'FAILED',
          failureReason: 'SQL error 258',
        },
      ],
      sidecars: [{ name: 'agent', memoryInMb: 1024, processTypes: ['web'] }],
      stats: {
        web: [
          {
            ...STATS,
            cpuPercent: 95,
            cpuEntitlementPercent: 120,
            logRateBytesPerSecond: 90,
            logRateLimitBytesPerSecond: 100,
          },
        ],
      },
      crashEvents: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-27T23:30:00Z',
          exitStatus: 137,
        },
      ],
      auditEvents: [
        {
          guid: 'e2',
          type: 'audit.app.update',
          createdAt: '2026-11-27T23:20:00Z',
        },
      ],
    });
    const report = await assessApp(evidence, {
      env: 'prod',
      now: new Date('2026-11-28T00:00:00Z'),
    });

    expect(find(report, 'app.staging')).toBe('fail');
    expect(find(report, 'app.tasks')).toBe('fail');
    expect(find(report, 'app.cpu')).toBe('warn');
    expect(find(report, 'app.log-rate')).toBe('warn');
    expect(find(report, 'app.sidecars')).toBe('warn');
    expect(find(report, 'app.readiness')).toBe('info');
    expect(find(report, 'app.recent-change')).toBe('warn');
  });

  it('applies memory and disk thresholds with prod tightening', async () => {
    const critical = appEvidence({
      stats: { web: [{ ...STATS, memBytes: 950 * MB, diskBytes: 1950 * MB }] },
    });
    const warning = appEvidence({
      stats: { web: [{ ...STATS, memBytes: 880 * MB }] },
    });
    const tiny = appEvidence({
      stats: { web: [{ ...STATS, memBytes: 100 * MB }] },
    });

    expect(find(await assessApp(critical), 'app.memory-usage')).toBe('fail');
    expect(find(await assessApp(critical), 'app.disk-usage')).toBe('fail');
    expect(find(await assessApp(warning), 'app.memory-usage')).toBe('warn');
    expect(find(await assessApp(warning, { env: 'prod' }), 'app.memory-usage')).toBe('fail');
    expect(find(await assessApp(tiny), 'app.memory-usage')).toBe('info');
  });

  it('fails recent OOM crashes and warns on older or app errors', async () => {
    const recent = appEvidence({
      crashEvents: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-27T23:00:00Z',
          exitStatus: 137,
          reason: 'CRASHED',
        },
      ],
    });
    const older = appEvidence({
      crashEvents: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-24T23:00:00Z',
          exitStatus: 137,
          reason: 'CRASHED',
        },
      ],
    });
    const appError = appEvidence({
      crashEvents: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          createdAt: '2026-11-27T23:00:00Z',
          exitStatus: 1,
          reason: 'CRASHED',
        },
      ],
    });
    const now = new Date('2026-11-28T00:00:00Z');

    expect(find(await assessApp(recent, { now }), 'app.crashes')).toBe('fail');
    expect(find(await assessApp(older, { now }), 'app.crashes')).toBe('warn');
    expect(find(await assessApp(appError, { now }), 'app.crashes')).toBe('warn');
  });

  it('checks the heap limit against the container', async () => {
    const over = appEvidence({
      processDetails: { web: { ...WEB, command: 'node --max-old-space-size=2048 server.js' } },
      env: {
        available: true,
        variables: { NODE_ENV: 'production' },
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      },
    });
    const missing = appEvidence({
      env: {
        available: true,
        variables: { NODE_ENV: 'production' },
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      },
      processes: [{ ...WEB, memoryInMb: 2048, command: 'node server.js' }],
      processDetails: {},
    });

    expect(find(await assessApp(over), 'app.heap-vs-quota')).toBe('fail');
    expect(find(await assessApp(missing), 'app.heap-vs-quota')).toBe('info');
  });

  it('warns on process health checks and non-production NODE_ENV', async () => {
    const evidence = appEvidence({
      processDetails: { web: { ...WEB, healthCheck: { type: 'process' } } },
      env: {
        available: true,
        variables: { NODE_ENV: 'development' },
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      },
    });

    expect(find(await assessApp(evidence), 'app.health-check')).toBe('warn');
    expect(find(await assessApp(evidence), 'app.node-env')).toBe('warn');
  });

  it('fails EOL Node.js and warns near EOL', async () => {
    const eol = appEvidence({
      droplet: {
        stack: 'cflinuxfs4',
        buildpacks: [{ detectOutput: 'nodejs 20.11.0' }],
      },
    });
    const near = appEvidence({
      droplet: {
        stack: 'cflinuxfs4',
        buildpacks: [{ detectOutput: 'nodejs 22.11.0' }],
      },
    });
    const now = new Date('2026-11-28T00:00:00Z');

    expect(find(await assessApp(eol, { now }), 'app.node-version')).toBe('fail');
    expect(find(await assessApp(near, { now }), 'app.node-version')).toBe('warn');
  });

  it('fails deprecated stacks and warns for production SSH', async () => {
    const evidence = appEvidence({
      droplet: { stack: 'cflinuxfs3', buildpacks: [] },
      sshEnabled: true,
    });

    expect(find(await assessApp(evidence), 'app.stack')).toBe('fail');
    expect(find(await assessApp(evidence, { env: 'prod' }), 'app.ssh')).toBe('warn');
  });

  it('checks bindings, OnPremise destinations and service operations', async () => {
    const noXsuaa = appEvidence({
      bindings: appEvidence().bindings.filter((binding) => !binding.name.includes('xsuaa')),
    });
    const onPremise = appEvidence({
      destinations: [{ name: 'S4', proxyType: 'OnPremise' }],
      bindings: appEvidence().bindings.filter((binding) => !binding.name.includes('conn')),
    });
    const failed = appEvidence({
      serviceInstances: [
        {
          guid: 'si-dest',
          name: 'my-destination',
          tags: ['destination'],
          lastOperation: { state: 'failed' },
        },
      ],
    });

    expect(find(await assessApp(noXsuaa), 'app.bindings')).toBe('warn');
    expect(find(await assessApp(onPremise), 'app.bindings')).toBe('fail');
    expect(find(await assessApp(failed), 'app.service-ops')).toBe('fail');
  });

  it('probes routes and treats 401 as reachable', async () => {
    const failed = await assessApp(appEvidence(), {
      probe: true,
      fetchImpl: (async () => ({ status: 500 })) as unknown as typeof fetch,
    });
    const auth = await assessApp(appEvidence(), {
      probe: true,
      fetchImpl: (async () => ({ status: 401 })) as unknown as typeof fetch,
    });

    expect(find(failed, 'app.routes')).toBe('fail');
    expect(find(auth, 'app.routes')).toBe('pass');
  });

  it('warns on plaintext secret names without printing values', async () => {
    const evidence = appEvidence({
      env: {
        available: true,
        variables: { DB_PASSWORD: 'super-secret-value', NODE_ENV: 'production' },
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      },
    });
    const report = await assessApp(evidence);
    const check = report.checks.find((entry) => entry.id === 'app.plaintext-secrets');

    expect(check?.status).toBe('warn');
    expect(JSON.stringify(check)).not.toContain('super-secret-value');
    expect(check?.details).toMatchObject({ names: ['DB_PASSWORD'] });
  });

  it('warns on canceled deployments and missing project bindings', async () => {
    const evidence = appEvidence({
      deployment: {
        guid: 'dep-guid',
        statusValue: 'FINALIZED',
        statusReason: 'CANCELED',
      },
    });
    const project = { mtaResources: ['missing-service'], cdsRequires: ['destination'] };

    expect(find(await assessApp(evidence), 'app.deployment')).toBe('warn');
    expect(find(await assessApp(evidence, { project }), 'app.project-bindings')).toBe('warn');
  });

  it('degrades to info when the app environment is not readable', async () => {
    const evidence = appEvidence({
      env: {
        available: false,
        unavailableReason: 'CF-NotAuthorized',
        variables: {},
        stagingNames: [],
        runningNames: [],
        stagingSelected: {},
        runningSelected: {},
        systemNames: [],
      },
      processDetails: { web: { ...WEB, command: 'node server.js' } },
    });
    const report = await assessApp(evidence);

    expect(find(report, 'app.node-env')).toBe('info');
    expect(find(report, 'app.plaintext-secrets')).toBe('info');
    expect(find(report, 'app.heap-vs-quota')).toBe('info');
  });

  it('handles missing processes, stats and droplet evidence', async () => {
    const evidence = appEvidence({
      processes: [],
      processDetails: {},
      stats: {},
      droplet: undefined,
    });
    const report = await assessApp(evidence);

    expect(find(report, 'app.instances-ha')).toBe('info');
    expect(find(report, 'app.instance-health')).toBe('info');
    expect(find(report, 'app.memory-usage')).toBe('info');
    expect(find(report, 'app.stack')).toBe('info');
    expect(find(report, 'app.node-version')).toBe('info');
    expect(report.status).toBe('pass');
  });
});

describe('space assessment', () => {
  it('reports apps, single instances, stacks and Node EOL', async () => {
    const report = await assessSpace(spaceEvidence(), { now: new Date('2026-11-28T00:00:00Z') });

    expect(find(report, 'space.apps')).toBe('pass');
    expect(find(report, 'space.instances')).toBe('pass');
    expect(find(report, 'space.stacks')).toBe('pass');
    expect(find(report, 'space.node-eol')).toBe('pass');
    expect(report.details?.apps).toHaveLength(2);
  });

  it('fails deprecated stacks and EOL Node versions', async () => {
    const report = await assessSpace(
      spaceEvidence({
        apps: [{ guid: 'a1', name: 'app1', state: 'STARTED' }],
        processes: [
          {
            guid: 'p1',
            appGuid: 'a1',
            type: 'web',
            instances: 2,
            memoryInMb: 1024,
            diskInMb: 2048,
          },
        ],
        droplets: {
          a1: { stack: 'cflinuxfs3', buildpacks: [{ detectOutput: 'nodejs 20.1.0' }] },
        },
      }),
      { now: new Date('2026-11-28T00:00:00Z') }
    );

    expect(find(report, 'space.stacks')).toBe('fail');
    expect(find(report, 'space.node-eol')).toBe('fail');
  });

  it('finds orphaned services and failed operations', async () => {
    const orphaned = await assessSpace(
      spaceEvidence({
        bindings: [],
        serviceInstances: [
          { guid: 'si1', name: 'db', tags: [], lastOperation: { state: 'succeeded' } },
          { guid: 'si2', name: 'orphan', tags: [], lastOperation: { state: 'failed' } },
        ],
      })
    );

    expect(find(orphaned, 'space.orphaned-services')).toBe('info');
    expect(find(orphaned, 'space.service-ops')).toBe('fail');
  });

  it('warns on unmapped routes, many keys and high quota usage', async () => {
    const report = await assessSpace(
      spaceEvidence({
        bindings: [
          { guid: 'b1', name: 'db', type: 'app', serviceInstanceGuid: 'si1', tags: [] },
          { guid: 'k1', name: 'k1', type: 'key', serviceInstanceGuid: 'si1', tags: [] },
          { guid: 'k2', name: 'k2', type: 'key', serviceInstanceGuid: 'si1', tags: [] },
          { guid: 'k3', name: 'k3', type: 'key', serviceInstanceGuid: 'si1', tags: [] },
        ],
        spaceQuota: { totalMemoryMb: 2500 },
      })
    );

    expect(find(report, 'space.unmapped-routes')).toBe('info');
    expect(find(report, 'space.service-keys')).toBe('warn');
    expect(find(report, 'space.quota')).toBe('warn');
  });

  it('warns when organization quota usage is above 80% even without a space quota', async () => {
    const report = await assessSpace(
      spaceEvidence({
        spaceQuota: undefined,
        orgQuota: { totalMemoryMb: 10000 },
        orgUsage: { memoryInMb: 8500, startedInstances: 10 },
      })
    );

    expect(find(report, 'space.quota')).toBe('warn');
  });

  it('runs deep app checks when app evidence is present', async () => {
    const failing = appEvidence({
      app: { guid: 'a1', name: 'app1', state: 'STOPPED' },
    });
    const report = await assessSpace(
      spaceEvidence({
        appDetails: { app1: failing },
      }),
      { env: 'prod' }
    );

    expect(find(report, 'space.deep')).toBe('fail');
  });

  it('checks security groups and blue-green headroom', async () => {
    const insecure = spaceEvidence({ securityGroups: [] });
    const constrained = spaceEvidence({
      securityGroups: [{ name: 'default', rulesCount: 2, running: true, hasPrivateCidr: true }],
      spaceQuota: { totalMemoryMb: 4000 },
    });

    expect(find(await assessSpace(insecure), 'space.security-groups')).toBe('warn');
    expect(find(await assessSpace(constrained), 'space.security-groups')).toBe('info');
    expect(find(await assessSpace(constrained), 'space.blue-green-headroom')).toBe('warn');
  });
});
