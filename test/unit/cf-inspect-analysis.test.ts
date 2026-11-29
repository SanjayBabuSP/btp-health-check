import { analyzeAppDetail, analyzeApps, analyzeEnv } from '../../src/cf/inspect/apps';
import {
  analyzeBuildpacks,
  analyzeBuilds,
  analyzeDroplets,
  analyzeHealthChecks,
  analyzeManifest,
  analyzePackages,
  analyzeRevisions,
  analyzeSidecars,
  analyzeStacks,
} from '../../src/cf/inspect/builds';
import { analyzeEvents, analyzeLogs } from '../../src/cf/inspect/events';
import { analyzeMarketplace } from '../../src/cf/inspect/marketplace';
import { analyzeQuota } from '../../src/cf/inspect/quota';
import { analyzeRoles } from '../../src/cf/inspect/roles';
import { analyzeRoutes } from '../../src/cf/inspect/routes';
import { analyzeSecurityGroups } from '../../src/cf/inspect/security-groups';
import { analyzeService, analyzeServices } from '../../src/cf/inspect/services';
import { analyzeTasks } from '../../src/cf/inspect/tasks';
import type {
  CfAppDetail,
  CfAppSummary,
  CfBuildEvidence,
  CfDropletEvidence,
  CfEnvSummary,
  CfEventEvidence,
  CfRevisionEvidence,
  CfSidecarEvidence,
  CfTaskEvidence,
} from '../../src/cf/types';

function ids(findings: Array<{ id: string }>): string[] {
  return findings.map((finding) => finding.id);
}

const APP: CfAppSummary = {
  guid: 'app',
  name: 'demo',
  state: 'STARTED',
  instances: 1,
  memoryInMb: 512,
  diskInMb: 1024,
  processTypes: ['web'],
  routes: ['demo.example.com'],
  maxMemoryRatio: 0.95,
};

describe('CF inspector analysers', () => {
  it('covers app list edge cases', () => {
    expect(ids(analyzeApps([]))).toContain('cf.apps.empty');
    expect(
      ids(analyzeApps([{ ...APP, state: 'STOPPED', maxMemoryRatio: 0.2 }], { env: 'prod' }))
    ).toEqual(expect.arrayContaining(['cf.apps.stopped', 'cf.apps.single-instance']));
    expect(ids(analyzeApps([{ ...APP, crashedInstances: 1, downInstances: 1 }]))).toContain(
      'cf.apps.crashed'
    );
  });

  it('covers app detail, env and role edge cases', () => {
    const detail: CfAppDetail = {
      guid: 'app',
      name: 'demo',
      state: 'STOPPED',
      processes: [
        {
          guid: 'proc',
          type: 'web',
          instances: 2,
          memoryInMb: 512,
          diskInMb: 1024,
          healthCheck: { type: 'process' },
        },
      ],
      stats: {
        web: [
          {
            index: 0,
            state: 'RUNNING',
            cpuPercent: 99,
            logRateBytesPerSecond: 90,
            logRateLimitBytesPerSecond: 100,
            memBytes: 500,
            memQuotaBytes: 512,
            diskBytes: 10,
            diskQuotaBytes: 1024,
          },
        ],
      },
      routes: [],
      sshEnabled: true,
    };
    const env: CfEnvSummary = {
      app: 'demo',
      available: true,
      environment: {},
      vcapServices: [],
    };
    const roles = { user: 'alice', roles: [] };

    expect(ids(analyzeAppDetail(detail, { env: 'prod' }))).toEqual(
      expect.arrayContaining(['app.cpu', 'app.log-rate', 'app.readiness', 'app.ssh', 'app.routes'])
    );
    expect(ids(analyzeAppDetail({ ...detail, stats: {} }))).toEqual(
      expect.arrayContaining(['cf.app.stopped', 'app.routes'])
    );
    expect(ids(analyzeEnv(env))).toContain('app.node-env');
    expect(ids(analyzeRoles(roles))).toContain('cf.whoami.no-roles');
    expect(
      ids(
        analyzeRoles({
          user: 'bob',
          roles: [{ type: 'space_auditor', space: 'prod', organization: 'org' }],
        })
      )
    ).toContain('cf.whoami.limited-access');
  });

  it('covers service, route, task and build analyzers', () => {
    expect(ids(analyzeServices([]))).toContain('cf.services.empty');
    expect(
      ids(
        analyzeServices(
          [
            {
              guid: 'si',
              name: 'db',
              boundApps: 0,
              keyCount: 0,
              planName: 'lite',
              lastOperation: { state: 'in progress' },
            },
          ],
          { env: 'prod' }
        )
      )
    ).toEqual(
      expect.arrayContaining([
        'cf.services.in-progress',
        'cf.services.unbound',
        'cf.services.trial-plan',
      ])
    );
    expect(
      ids(
        analyzeService({
          guid: 'si',
          name: 'db',
          boundApps: 0,
          keyCount: 3,
          boundAppNames: [],
          serviceKeyNames: ['a', 'b', 'c'],
          oldestKeyAgeDays: 120,
          lastOperation: { state: 'failed' },
        })
      )
    ).toEqual(expect.arrayContaining(['cf.service.failed-operation', 'cf.service.keys']));
    expect(
      ids(
        analyzeService({
          guid: 'si',
          name: 'db',
          boundApps: 1,
          keyCount: 0,
          boundAppNames: ['app'],
          serviceKeyNames: [],
        })
      )
    ).toContain('cf.service.healthy');
    expect(ids(analyzeRoutes([]))).toContain('cf.routes.empty');
    expect(
      ids(
        analyzeRoutes([
          {
            guid: 'r',
            url: 'demo.example.com',
            destinationCount: 1,
            appStates: ['STOPPED'],
          },
        ])
      )
    ).toContain('cf.routes.stopped-app');

    const tasks: CfTaskEvidence[] = [
      { guid: 't1', name: 'cleanup', state: 'FAILED' },
      { guid: 't2', name: 'deploy', state: 'FAILED', failureReason: 'SQL error 258' },
      { guid: 't3', name: 'worker', state: 'RUNNING' },
    ];
    expect(ids(analyzeTasks(tasks))).toEqual(
      expect.arrayContaining(['app.tasks', 'cf.tasks.in-progress'])
    );
    expect(ids(analyzeTasks([]))).toContain('cf.tasks.empty');

    const builds: CfBuildEvidence[] = [
      { guid: 'b1', state: 'FAILED', error: 'staging' },
      { guid: 'b2', state: 'FAILED' },
    ];
    expect(ids(analyzeBuilds(builds))).toEqual(
      expect.arrayContaining(['cf.builds.failed', 'cf.builds.repeated-failures'])
    );
    expect(ids(analyzeBuilds([{ guid: 'b', state: 'STAGING' }]))).toContain(
      'cf.builds.in-progress'
    );
    expect(ids(analyzeBuilds([]))).toContain('cf.builds.empty');
  });

  it('covers package, droplet, revision, sidecar, health and platform analyzers', () => {
    const droplets: CfDropletEvidence[] = [
      { guid: 'd2', stack: 'cflinuxfs4', buildpacks: [{ name: 'nodejs' }] },
      { guid: 'd1', stack: 'cflinuxfs3', buildpacks: [{ name: 'nodejs' }] },
    ];
    expect(ids(analyzePackages([{ guid: 'p', state: 'FAILED' }]))).toContain('cf.packages.failed');
    expect(ids(analyzePackages([]))).toContain('cf.packages.empty');
    expect(ids(analyzeDroplets(droplets))).toContain('cf.droplets.changed');
    expect(ids(analyzeDroplets([{ guid: 'd', stack: 'cflinuxfs3', buildpacks: [] }]))).toContain(
      'app.stack'
    );
    expect(ids(analyzeDroplets([]))).toContain('cf.droplets.empty');

    const revisions: CfRevisionEvidence[] = [
      { guid: 'r2', version: 2, createdAt: new Date().toISOString() },
      { guid: 'r1', version: 1, deployed: true },
    ];
    expect(ids(analyzeRevisions(revisions))).toEqual(
      expect.arrayContaining(['cf.revisions.deployed', 'cf.revisions.recent'])
    );
    expect(ids(analyzeRevisions([]))).toContain('cf.revisions.empty');

    const sidecars: CfSidecarEvidence[] = [{ name: 'agent', memoryInMb: 256, processTypes: [] }];
    expect(ids(analyzeSidecars(sidecars, 512))).toContain('cf.sidecars.memory');
    expect(ids(analyzeSidecars([]))).toContain('cf.sidecars.empty');

    expect(ids(analyzeHealthChecks([]))).toContain('cf.health-checks.empty');
    expect(ids(analyzeHealthChecks([{ type: 'web' }]))).toContain('app.health-check');
    expect(
      ids(analyzeHealthChecks([{ type: 'web', healthCheck: { type: 'http', timeout: 90 } }]))
    ).toContain('app.readiness');

    expect(ids(analyzeManifest([]))).toContain('cf.manifest.secrets');
    expect(ids(analyzeStacks([]))).toContain('cf.stacks.empty');
    expect(
      ids(analyzeBuildpacks([{ name: 'nodejs', enabled: false, locked: true }], ['nodejs']))
    ).toContain('cf.buildpacks.disabled');
    expect(ids(analyzeBuildpacks([], []))).toContain('cf.buildpacks.empty');
  });

  it('covers security, quota, marketplace, events and logs analyzers', () => {
    expect(ids(analyzeSecurityGroups([]))).toEqual(
      expect.arrayContaining(['cf.security-groups.none', 'cf.security-groups.empty-list'])
    );
    expect(ids(analyzeSecurityGroups([{ name: 'sg', rulesCount: 0, running: true }]))).toContain(
      'cf.security-groups.empty'
    );
    expect(
      ids(
        analyzeSecurityGroups([{ name: 'sg', rulesCount: 1, running: true, hasPrivateCidr: true }])
      )
    ).toContain('cf.security-groups.private-egress');

    expect(ids(analyzeQuota({}))).toContain('space.quota');
    expect(
      ids(
        analyzeQuota({
          space: { totalMemoryMb: 1024 },
          appsMemoryUsedMb: 900,
          largestAppMemoryMb: 512,
        })
      )
    ).toEqual(expect.arrayContaining(['space.quota', 'space.blue-green-headroom']));
    expect(ids(analyzeQuota({ space: { totalMemoryMb: 2048 }, appsMemoryUsedMb: 100 }))).toContain(
      'cf.quota.headroom'
    );

    expect(ids(analyzeMarketplace([]))).toContain('cf.marketplace.empty');
    expect(ids(analyzeMarketplace([], { offering: 'destination' }))).toContain(
      'cf.marketplace.missing'
    );
    expect(
      ids(
        analyzeMarketplace(
          [{ name: 'destination', plans: [{ guid: 'p', name: 'lite', free: true }] }],
          { offering: 'destination', env: 'prod' }
        )
      )
    ).toEqual(expect.arrayContaining(['cf.marketplace.found', 'cf.marketplace.trial-plan']));

    const events: CfEventEvidence[] = [
      {
        guid: 'e',
        type: 'audit.app.process.crash',
        createdAt: new Date().toISOString(),
        data: { exit_status: 137 },
      },
    ];
    expect(ids(analyzeEvents(events))).toContain('cf.events.crashes');
    expect(ids(analyzeEvents([]))).toContain('cf.events.empty');

    expect(ids(analyzeLogs([]))).toContain('cf.logs.empty');
    expect(
      ids(
        analyzeLogs([
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'heap out of memory' },
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'ENOTFOUND db' },
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'ETIMEDOUT' },
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'Invalid JWT' },
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'exceeded log rate limit' },
          { sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'generic failure' },
        ])
      )
    ).toEqual(
      expect.arrayContaining([
        'logs.oom-v8',
        'logs.enotfound',
        'logs.etimedout',
        'logs.xsuaa-jwt',
        'logs.log-rate-exceeded',
      ])
    );
    expect(
      ids(analyzeLogs([{ sourceType: 'APP/PROC/WEB', stream: 'ERR', message: 'generic failure' }]))
    ).toContain('logs.errors');
  });
});
