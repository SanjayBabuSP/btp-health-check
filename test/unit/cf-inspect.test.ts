import Ajv2020 from 'ajv/dist/2020';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCfInspector } from '../../src/cf/inspect';
import { renderInspectText } from '../../src/cf/inspect/render';
import type { CfRunner, CfTargetInfo } from '../../src/cf/types';
import type { Report } from '../../src/report/types';
import schema from '../../schema/report.v1.json';
import { createCfRunner, TARGET } from '../helpers/cf-api';

const validator = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const NOW = new Date('2026-11-29T12:00:00.000Z');
const APP = 'app-guid';
const SPACE = 'space-guid';
const ORG = 'org-guid';
const PROC = 'proc-guid';
const SI = 'si-guid';
const PLAN = 'plan-guid';
const OFFERING = 'offering-guid';
const TOKEN = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
  JSON.stringify({ user_id: 'user-guid', user_name: 'alice' })
).toString('base64url')}.signature`;
const TARGET_PROD: CfTargetInfo = { ...TARGET, space: 'prod', spaceGuid: SPACE };
const LOGS = [
  '2026-11-29T11:58:00.00+0000 [APP/PROC/WEB/0] ERR Error: out of memory',
  '2026-11-29T11:58:01.00+0000 [RTR/0] GET /api 500 12ms',
  '2026-11-29T11:58:02.00+0000 [APP/PROC/WEB/0] connect ECONNREFUSED 10.0.0.1:443',
].join('\n');
const MANIFEST = `applications:
- name: demo
  env:
    NODE_ENV: production
    DB_PASSWORD: supersecret
`;

function responses(): Map<string, unknown> {
  const map = new Map<string, unknown>();

  for (const [path, value] of Object.entries({
    '/v3/apps?space_guids=space-guid&per_page=5000': {
      resources: [
        {
          guid: APP,
          name: 'demo',
          state: 'STARTED',
          relationships: { space: { data: { guid: SPACE } } },
        },
      ],
    },
    '/v3/processes?space_guids=space-guid&per_page=5000': {
      resources: [
        {
          guid: PROC,
          type: 'web',
          instances: 2,
          memory_in_mb: 512,
          disk_in_mb: 1024,
          relationships: { app: { data: { guid: APP } } },
        },
      ],
    },
    [`/v3/apps?names=demo&per_page=2&space_guids=${SPACE}`]: {
      resources: [
        {
          guid: APP,
          name: 'demo',
          state: 'STARTED',
          relationships: { space: { data: { guid: SPACE } } },
        },
      ],
    },
    [`/v3/apps/${APP}/processes`]: {
      resources: [
        {
          guid: PROC,
          type: 'web',
          instances: 2,
          memory_in_mb: 512,
          disk_in_mb: 1024,
          relationships: { app: { data: { guid: APP } } },
        },
      ],
    },
    [`/v3/apps/${APP}/processes/web`]: {
      guid: PROC,
      type: 'web',
      instances: 2,
      memory_in_mb: 512,
      disk_in_mb: 1024,
      command: 'node --max-old-space-size=384 server.js',
      health_check: { type: 'process', data: { timeout: 5 } },
      relationships: { app: { data: { guid: APP } } },
    },
    [`/v3/processes/${PROC}/stats`]: {
      resources: [
        {
          type: 'web',
          index: 0,
          state: 'RUNNING',
          uptime: 9000,
          usage: {
            mem: 480 * 1024 * 1024,
            disk: 1000000,
            cpu: 95,
            cpu_entitlement: 120,
            log_rate: 900,
          },
          log_rate_limit: 1000,
          mem_quota: 512 * 1024 * 1024,
          disk_quota: 1024 * 1024 * 1024,
          host: 'cell-1',
          isolation_segment: 'default',
        },
        {
          type: 'web',
          index: 1,
          state: 'CRASHED',
          uptime: 10,
          usage: { mem: 1000, disk: 1000 },
          mem_quota: 512 * 1024 * 1024,
          disk_quota: 1024 * 1024 * 1024,
        },
      ],
    },
    [`/v3/apps/${APP}/routes`]: {
      resources: [{ guid: 'route-guid', url: 'demo.example.com' }],
    },
    [`/v3/apps/${APP}/env`]: {
      environment_variables: {
        NODE_ENV: 'development',
        NODE_OPTIONS: '--max-old-space-size=384',
        DB_PASSWORD: 'supersecret',
      },
      staging_env_json: {},
      running_env_json: {},
      system_env_json: { VCAP_SERVICES: { destination: [{ name: 'dest' }, { name: 'dest2' }] } },
    },
    [`/v3/service_credential_bindings?app_guids=${APP}&per_page=5000`]: {
      resources: [
        {
          guid: 'binding-guid',
          name: 'db',
          type: 'app',
          created_at: '2026-01-01T00:00:00Z',
          relationships: {
            service_instance: { data: { guid: SI } },
            app: { data: { guid: APP } },
          },
        },
      ],
    },
    [`/v3/service_credential_bindings?service_instance_guids=${SI}&per_page=5000`]: {
      resources: [
        {
          guid: 'binding-guid',
          name: 'db',
          type: 'app',
          created_at: '2026-01-01T00:00:00Z',
          relationships: { service_instance: { data: { guid: SI } }, app: { data: { guid: APP } } },
        },
        {
          guid: 'key-1',
          name: 'old-key',
          type: 'key',
          created_at: '2025-01-01T00:00:00Z',
          relationships: { service_instance: { data: { guid: SI } } },
        },
        {
          guid: 'key-2',
          name: 'second-key',
          type: 'key',
          created_at: '2025-02-01T00:00:00Z',
          relationships: { service_instance: { data: { guid: SI } } },
        },
        {
          guid: 'key-3',
          name: 'third-key',
          type: 'key',
          created_at: '2025-03-01T00:00:00Z',
          relationships: { service_instance: { data: { guid: SI } } },
        },
      ],
    },
    [`/v3/service_instances?guids=${SI}&fields%5Bservice_plan%5D=name&per_page=5000`]: {
      resources: [
        {
          guid: SI,
          name: 'db-instance',
          type: 'managed',
          last_operation: { state: 'failed', description: 'broker failed' },
          relationships: { service_plan: { data: { guid: PLAN } } },
        },
      ],
      included: { service_plans: [{ guid: PLAN, name: 'lite' }] },
    },
    [`/v3/service_instances?space_guids=${SPACE}&fields%5Bservice_plan%5D=name&per_page=5000`]: {
      resources: [
        {
          guid: SI,
          name: 'db-instance',
          type: 'managed',
          last_operation: { state: 'failed', description: 'broker failed' },
          relationships: { service_plan: { data: { guid: PLAN } } },
        },
      ],
      included: { service_plans: [{ guid: PLAN, name: 'lite' }] },
    },
    [`/v3/service_instances?names=db-instance&space_guids=${SPACE}&fields%5Bservice_plan%5D=name&per_page=2`]:
      {
        resources: [
          {
            guid: SI,
            name: 'db-instance',
            type: 'managed',
            last_operation: { state: 'failed', description: 'broker failed' },
            relationships: { service_plan: { data: { guid: PLAN } } },
          },
        ],
        included: { service_plans: [{ guid: PLAN, name: 'lite' }] },
      },
    [`/v3/service_plans/${PLAN}`]: {
      guid: PLAN,
      name: 'lite',
      relationships: { service_offering: { data: { guid: OFFERING } } },
    },
    [`/v3/service_offerings/${OFFERING}`]: { guid: OFFERING, name: 'destination' },
    '/v3/service_offerings?per_page=5000': {
      resources: [{ guid: OFFERING, name: 'destination', description: 'Destination' }],
    },
    '/v3/service_plans?per_page=5000': {
      resources: [
        {
          guid: PLAN,
          name: 'lite',
          free: true,
          relationships: { service_offering: { data: { guid: OFFERING } } },
        },
        {
          guid: 'standard-plan',
          name: 'standard',
          free: false,
          relationships: { service_offering: { data: { guid: OFFERING } } },
        },
      ],
    },
    [`/v3/apps/${APP}/ssh_enabled`]: { enabled: true },
    [`/v3/apps/${APP}/droplets/current`]: {
      guid: 'droplet-2',
      stack: 'cflinuxfs4',
      created_at: '2026-11-29T11:50:00Z',
      buildpacks: [{ name: 'nodejs_buildpack', detect_output: 'nodejs 22.11.0' }],
    },
    [`/v3/audit_events?target_guids=${APP}&types=audit.app.process.crash&order_by=-created_at&per_page=20`]:
      { resources: [] },
    [`/v3/audit_events?target_guids=${APP}&order_by=-created_at&per_page=100`]: {
      resources: [
        {
          guid: 'e1',
          type: 'audit.app.process.crash',
          created_at: '2026-11-29T11:50:00Z',
          actor: { name: 'alice' },
          data: {
            exit_status: 137,
            jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.signature12345',
          },
        },
        {
          guid: 'e2',
          type: 'audit.app.process.crash',
          created_at: '2026-11-29T11:40:00Z',
          data: { exit_status: 137 },
        },
        {
          guid: 'e3',
          type: 'audit.app.process.crash',
          created_at: '2026-11-29T11:30:00Z',
          data: { exit_status: 137 },
        },
        {
          guid: 'e4',
          type: 'audit.app.update',
          created_at: '2026-11-29T11:45:00Z',
          data: { name: 'demo' },
        },
      ],
    },
    [`/v3/deployments?app_guids=${APP}&order_by=-created_at&per_page=1`]: { resources: [] },
    '/v3/environment_variable_groups/running': { name: 'running', var: {} },
    '/v3/environment_variable_groups/staging': { name: 'staging', var: {} },
    [`/v3/apps/${APP}/tasks?order_by=-created_at&per_page=100`]: {
      resources: [
        {
          guid: 'task-1',
          name: 'db-deployer',
          state: 'FAILED',
          command: 'cds deploy --to hana',
          created_at: '2026-11-29T11:00:00Z',
          result: { failure_reason: 'SQL error 258: insufficient privilege' },
        },
      ],
    },
    [`/v3/builds?app_guids=${APP}&order_by=-created_at&per_page=20`]: {
      resources: [
        {
          guid: 'build-1',
          state: 'FAILED',
          error: 'Staging failed: out of memory',
          created_at: '2026-11-29T10:00:00Z',
          lifecycle: { type: 'buildpack' },
        },
      ],
    },
    [`/v3/apps/${APP}/packages?order_by=-created_at`]: {
      resources: [
        { guid: 'pkg-1', state: 'FAILED', type: 'bits', created_at: '2026-11-29T09:00:00Z' },
      ],
    },
    [`/v3/apps/${APP}/droplets?order_by=-created_at`]: {
      resources: [
        {
          guid: 'droplet-2',
          stack: 'cflinuxfs4',
          created_at: '2026-11-29T11:50:00Z',
          buildpacks: [{ name: 'nodejs_buildpack' }],
        },
        {
          guid: 'droplet-1',
          stack: 'cflinuxfs3',
          created_at: '2026-11-29T09:00:00Z',
          buildpacks: [{ name: 'nodejs_buildpack' }],
        },
      ],
    },
    [`/v3/apps/${APP}/revisions?per_page=100`]: {
      resources: [
        {
          guid: 'rev-2',
          version: 2,
          description: 'new env',
          created_at: '2026-11-29T11:55:00Z',
        },
        { guid: 'rev-1', version: 1, created_at: '2026-11-28T00:00:00Z' },
      ],
    },
    [`/v3/apps/${APP}/revisions/deployed`]: { guid: 'rev-1', version: 1 },
    [`/v3/apps/${APP}/sidecars`]: {
      resources: [
        {
          name: 'log-agent',
          command: 'agent --token secret',
          memory_in_mb: 256,
          process_types: ['web'],
        },
      ],
    },
    [`/v3/apps/${APP}/manifest`]: MANIFEST,
    '/v3/stacks?per_page=5000': {
      resources: [
        { guid: 'stack-3', name: 'cflinuxfs3', description: 'deprecated' },
        { guid: 'stack-4', name: 'cflinuxfs4', description: 'current' },
      ],
    },
    '/v3/buildpacks?per_page=5000': {
      resources: [
        {
          guid: 'bp-1',
          name: 'nodejs_buildpack',
          filename: 'nodejs.zip',
          enabled: false,
          locked: false,
        },
        {
          guid: 'bp-2',
          name: 'staticfile_buildpack',
          filename: 'static.zip',
          enabled: true,
          locked: false,
        },
      ],
    },
    [`/v3/spaces/${SPACE}/running_security_groups?per_page=5000`]: {
      resources: [
        {
          guid: 'sg-1',
          name: 'default',
          rules: [
            { protocol: 'tcp', destination: '10.0.0.0/8', ports: '443' },
            { protocol: 'tcp', destination: '0.0.0.0/0', ports: '443' },
          ],
        },
      ],
    },
    [`/v3/spaces/${SPACE}/staging_security_groups?per_page=5000`]: {
      resources: [{ guid: 'sg-1', name: 'default', rules: [] }],
    },
    [`/v3/spaces/${SPACE}`]: {
      guid: SPACE,
      name: 'prod',
      relationships: {
        organization: { data: { guid: ORG } },
        quota: { data: { guid: 'quota-guid' } },
      },
    },
    [`/v3/space_quotas/quota-guid`]: {
      guid: 'quota-guid',
      name: 'default',
      apps: { total_memory_in_mb: 1024, total_instances: 10 },
      services: { total_service_instances: 10, total_service_keys: 10 },
      routes: { total_routes: 10 },
    },
    [`/v3/organizations/${ORG}`]: {
      guid: ORG,
      name: 'org',
      relationships: { quota: { data: { guid: 'org-quota-guid' } } },
    },
    '/v3/organization_quotas/org-quota-guid': {
      guid: 'org-quota-guid',
      name: 'org-default',
      apps: { total_memory_in_mb: 2048 },
    },
    [`/v3/organizations/${ORG}/usage_summary`]: {
      usage_summary: { memory_in_mb: 900, started_instances: 5 },
    },
    '/v3/routes?space_guids=space-guid&per_page=5000': {
      resources: [
        {
          guid: 'route-guid',
          url: 'demo.example.com',
          relationships: { domain: { data: { guid: 'domain-guid' } } },
        },
        {
          guid: 'route-unmapped',
          url: 'unused.example.com',
          relationships: { domain: { data: { guid: 'domain-guid' } } },
        },
      ],
    },
    '/v3/routes/route-guid/destinations': {
      resources: [{ relationships: { app: { data: { guid: APP } } } }],
    },
    '/v3/routes/route-unmapped/destinations': { resources: [] },
    '/v3/domains?per_page=5000': {
      resources: [{ guid: 'domain-guid', name: 'example.com' }],
    },
    '/v3/roles?per_page=5000&user_guids=user-guid&include=space,organization': {
      resources: [
        {
          guid: 'role-1',
          type: 'space_developer',
          relationships: {
            space: { data: { guid: SPACE } },
            organization: { data: { guid: ORG } },
          },
        },
        {
          guid: 'role-2',
          type: 'space_auditor',
          relationships: {
            space: { data: { guid: SPACE } },
            organization: { data: { guid: ORG } },
          },
        },
      ],
      included: {
        spaces: [{ guid: SPACE, name: 'prod' }],
        organizations: [{ guid: ORG, name: 'org' }],
      },
    },
    '/v3/info': {
      version: '3.180.0',
      authorization_endpoint: 'https://login.example.test',
      clientsecret: 'secret',
    },
  })) {
    map.set(`curl ${path}`, value);
  }

  return map;
}

function inspector(
  overrides: { runner?: CfRunner; target?: CfTargetInfo } = {}
): ReturnType<typeof createCfInspector> {
  const base = createCfRunner(responses());
  const runner: CfRunner = (args) => {
    if (args[0] === 'logs') {
      return LOGS;
    }

    return (overrides.runner ?? base)(args);
  };

  return createCfInspector({
    runner,
    target: overrides.target ?? TARGET_PROD,
    env: 'prod',
    now: NOW,
    accessToken: TOKEN,
  });
}

function assertValid(report: Report): void {
  const valid = validator(report);

  if (!valid) {
    throw new Error(`${report.command}: ${JSON.stringify(validator.errors, null, 2)}`);
  }

  expect(valid).toBe(true);
}

describe('CF inspector', () => {
  it('validates every parity command against the report schema', async () => {
    const cf = inspector();
    const reports = await Promise.all([
      cf.target(),
      cf.whoami(),
      cf.apps(),
      cf.app('demo'),
      cf.env('demo'),
      cf.events('demo'),
      cf.logs('demo'),
      cf.services(),
      cf.service('db-instance'),
      cf.serviceKeys('db-instance'),
      cf.routes(),
      cf.tasks('demo'),
      cf.builds('demo'),
      cf.droplets('demo'),
      cf.packages('demo'),
      cf.revisions('demo'),
      cf.sidecars('demo'),
      cf.manifest('demo'),
      cf.healthCheck('demo'),
      cf.stacks(),
      cf.buildpacks('demo'),
      cf.securityGroups(),
      cf.quota(),
      cf.marketplace('destination'),
      cf.get('/v3/info'),
      cf.timeline('demo'),
      cf.doctor('demo'),
    ]);

    for (const report of reports) {
      assertValid(report);
    }

    expect(reports.map((report) => report.command)).toContain('cf marketplace');
  });

  it('analyses apps, app instances, services, routes, tasks and builds', async () => {
    const cf = inspector();
    const apps = await cf.apps();
    const app = await cf.app('demo');
    const services = await cf.services();
    const routes = await cf.routes();
    const tasks = await cf.tasks('demo');
    const builds = await cf.builds('demo');

    expect(ids(apps)).toEqual(expect.arrayContaining(['cf.apps.crashed']));
    expect(ids(app)).toEqual(
      expect.arrayContaining(['cf.app.instance-health', 'app.cpu', 'app.log-rate'])
    );
    expect(ids(services)).toEqual(expect.arrayContaining(['cf.services.failed-operation']));
    expect(ids(routes)).toEqual(expect.arrayContaining(['space.unmapped-routes']));
    expect(ids(tasks)).toContain('app.tasks');
    expect(ids(builds)).toContain('cf.builds.failed');
  });

  it('redacts env, events, manifest, sidecar commands and get results', async () => {
    const cf = inspector();
    const env = await cf.env('demo');
    const events = await cf.events('demo');
    const manifest = await cf.manifest('demo');
    const sidecars = await cf.sidecars('demo');
    const get = await cf.get('/v3/info');
    const output = JSON.stringify([env, events, manifest, sidecars, get]);

    expect(output).not.toContain('supersecret');
    expect(output).not.toContain('agent --token secret');
    expect(output).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(env.data?.environment.DB_PASSWORD).toMatch(/redacted/);
    expect(manifest.data?.manifest).toContain('‹redacted');
    expect(get.data).not.toHaveProperty('clientsecret', 'secret');
  });

  it('analyses logs, events, quota, marketplace, stacks, buildpacks and security groups', async () => {
    const cf = inspector();
    const logs = await cf.logs('demo');
    const events = await cf.events('demo');
    const quota = await cf.quota();
    const marketplace = await cf.marketplace('destination');
    const missing = await cf.marketplace('missing-offering');
    const stacks = await cf.stacks();
    const buildpacks = await cf.buildpacks('demo');
    const groups = await cf.securityGroups();

    expect(ids(logs)).toEqual(expect.arrayContaining(['logs.oom-container', 'logs.econnrefused']));
    expect(ids(events)).toEqual(
      expect.arrayContaining(['cf.events.crash-burst', 'cf.events.recent-change'])
    );
    expect(ids(quota)).toEqual(expect.arrayContaining(['space.blue-green-headroom']));
    expect(ids(marketplace)).toContain('cf.marketplace.found');
    expect(ids(missing)).toContain('cf.marketplace.missing');
    expect(ids(stacks)).toContain('cf.stacks.deprecated');
    expect(ids(buildpacks)).toContain('cf.buildpacks.disabled');
    expect(ids(groups)).toContain('cf.security-groups.private-egress');
  });

  it('builds a timeline and a ranked doctor report', async () => {
    const cf = inspector();
    const timeline = await cf.timeline('demo');
    const doctor = await cf.doctor('demo');
    const at = (timeline.data?.entries ?? []).map((entry) => entry.at);

    expect(at).toEqual([...at].sort());
    expect(ids(timeline)).toContain('cf.timeline.change-before-crash');
    expect(ids(doctor)).toContain('doctor.root-cause');
    expect(doctor.data?.rootCauseCandidates[0]?.id).toBeTruthy();
    expect(doctor.data?.memory?.verdict?.class).toBe('container-oom');
  });

  it('maps permission failures to skip findings', async () => {
    const denial = JSON.stringify({
      errors: [{ code: 10003, title: 'CF-NotAuthorized', detail: 'denied' }],
    });
    const base = createCfRunner(responses());
    const cf = createCfInspector({
      runner: (args) => {
        if (args[0] === 'curl' && args[1]?.endsWith('/env')) {
          return denial;
        }

        return base(args);
      },
      target: TARGET_PROD,
      env: 'prod',
    });
    const report = await cf.env('demo');

    expect(report.status).toBe('pass');
    expect(report.findings[0]).toMatchObject({
      id: 'cf.permissions',
      status: 'skip',
      requires: 'SpaceDeveloper',
    });
  });

  it('replays a recorded bundle offline', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'btp-inspect-from-'));
    mkdirSync(path.join(dir, 'requests'), { recursive: true });
    writeFileSync(
      path.join(dir, 'requests', 'apps.json'),
      JSON.stringify({ resources: [{ guid: APP, name: 'demo', state: 'STARTED' }] })
    );
    writeFileSync(
      path.join(dir, 'requests', 'processes.json'),
      JSON.stringify({
        resources: [
          {
            guid: PROC,
            type: 'web',
            instances: 1,
            memory_in_mb: 512,
            disk_in_mb: 1024,
            relationships: { app: { data: { guid: APP } } },
          },
        ],
      })
    );
    writeFileSync(
      path.join(dir, 'index.json'),
      JSON.stringify({
        tool: 'btp-health-check',
        recordedAt: '2026-11-29T00:00:00Z',
        target: TARGET_PROD,
        requests: [
          {
            args: ['curl', `/v3/apps?space_guids=${SPACE}&per_page=5000`],
            path: `/v3/apps?space_guids=${SPACE}&per_page=5000`,
            file: 'requests/apps.json',
          },
          {
            args: ['curl', `/v3/processes?space_guids=${SPACE}&per_page=5000`],
            path: `/v3/processes?space_guids=${SPACE}&per_page=5000`,
            file: 'requests/processes.json',
          },
        ],
      })
    );

    try {
      const cf = createCfInspector({ from: dir });
      const report = await cf.apps();

      assertValid(report);
      expect(report.data).toHaveLength(1);
      expect(report.data?.[0]?.name).toBe('demo');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('renders every parity command in text mode', async () => {
    const cf = inspector();
    const reports = await Promise.all([
      cf.target(),
      cf.whoami(),
      cf.apps(),
      cf.app('demo'),
      cf.env('demo'),
      cf.events('demo'),
      cf.logs('demo'),
      cf.services(),
      cf.service('db-instance'),
      cf.serviceKeys('db-instance'),
      cf.routes(),
      cf.tasks('demo'),
      cf.builds('demo'),
      cf.droplets('demo'),
      cf.packages('demo'),
      cf.revisions('demo'),
      cf.sidecars('demo'),
      cf.manifest('demo'),
      cf.healthCheck('demo'),
      cf.stacks(),
      cf.buildpacks('demo'),
      cf.securityGroups(),
      cf.quota(),
      cf.marketplace('destination'),
      cf.get('/v3/info'),
      cf.timeline('demo'),
      cf.doctor('demo'),
    ]);

    for (const report of reports) {
      const text = renderInspectText(report);
      expect(text).toContain(report.command);
      expect(text).toContain('Summary:');
    }
  });

  it('analyses token, target and permission edge cases', async () => {
    const expired = createCfInspector({
      target: { ...TARGET_PROD, tokenExpiresInSeconds: -1 },
    });
    const expiring = createCfInspector({
      target: { ...TARGET_PROD, tokenExpiresInSeconds: 60 },
    });
    const noSpace = createCfInspector({ target: { warnings: [] } });

    expect(ids(await expired.target())).toContain('cf.target.token-expired');
    expect(ids(await expiring.target())).toContain('cf.target.token-expiry');
    expect(ids(await noSpace.target())).toEqual(expect.arrayContaining(['cf.target.no-space']));
  });

  it('renders a cf-like text table', async () => {
    const cf = inspector();
    const apps = renderInspectText(await cf.apps());
    const app = renderInspectText(await cf.app('demo'));

    expect(apps).toContain('cf apps');
    expect(apps).toMatch(/name\s+state\s+instances/);
    expect(apps).toContain('demo');
    expect(app).toContain('Processes:');
    expect(app).toContain('Instances:');
    expect(app).toContain('cpu %');
  });
});

function ids(report: Report): string[] {
  return report.findings.map((finding) => finding.id);
}
