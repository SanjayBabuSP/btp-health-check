import type { CfRunner } from '../../src/cf/client';
import type { CfTargetInfo } from '../../src/cf/types';

export const TARGET: CfTargetInfo = {
  apiUrl: 'https://api.example.test',
  org: 'org',
  space: 'space',
  organizationGuid: 'org-guid',
  spaceGuid: 'space-guid',
  warnings: [],
};

export const APP_GUID = 'app-guid';
export const SPACE_GUID = 'space-guid';
export const PROC_GUID = 'proc-guid';
export const SI_GUID = 'si-guid';
export const PLAN_GUID = 'plan-guid';

export function createCfRunner(responses: Map<string, unknown>): CfRunner {
  return (args) => {
    const key = args.join(' ');
    const value = responses.get(key);

    if (value === undefined) {
      throw new Error(`unexpected cf command: ${key}`);
    }

    return typeof value === 'string' ? value : JSON.stringify(value);
  };
}

export function appApiResponses(): Map<string, unknown> {
  return new Map<string, unknown>([
    ['version', 'cf version 8.7.0+fixture'],
    ['curl /v3/info', { version: '3.180.0', authorization_endpoint: 'https://login.example.test' }],
    [
      'curl /v3/organizations?names=org&per_page=2',
      { resources: [{ guid: 'org-guid', name: 'org' }] },
    ],
    [
      'curl /v3/spaces?names=space&per_page=2&organization_guids=org-guid',
      { resources: [{ guid: SPACE_GUID, name: 'space' }] },
    ],
    [
      `curl /v3/apps?names=demo&per_page=2&space_guids=${SPACE_GUID}`,
      {
        resources: [
          {
            guid: APP_GUID,
            name: 'demo',
            state: 'STARTED',
            created_at: '2026-01-01T00:00:00Z',
            relationships: { space: { data: { guid: SPACE_GUID } } },
          },
        ],
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/env`,
      {
        environment_variables: {
          LOG_LEVEL: 'debug',
          DB_PASSWORD: 'secret',
          NODE_ENV: 'production',
        },
        staging_env_json: { NODE_OPTIONS: '--max-old-space-size=256' },
        running_env_json: { NODE_ENV: 'production' },
        system_env_json: { VCAP_SERVICES: { db: [] } },
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/processes`,
      {
        resources: [
          {
            guid: PROC_GUID,
            type: 'web',
            instances: 1,
            memory_in_mb: 512,
            disk_in_mb: 1024,
            health_check: {
              type: 'http',
              data: { endpoint: '/health', invocation_timeout: 10, timeout: 5 },
            },
            relationships: { app: { data: { guid: APP_GUID } } },
          },
        ],
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/processes/web`,
      {
        guid: PROC_GUID,
        type: 'web',
        instances: 1,
        memory_in_mb: 512,
        disk_in_mb: 1024,
        command: 'node --max-old-space-size=384 server.js',
        health_check: {
          type: 'http',
          data: { endpoint: '/health', invocation_timeout: 10, timeout: 5 },
        },
        relationships: { app: { data: { guid: APP_GUID } } },
      },
    ],
    [
      `curl /v3/processes/${PROC_GUID}/stats`,
      {
        resources: [
          {
            type: 'web',
            index: 0,
            state: 'RUNNING',
            uptime: 9000,
            usage: { mem: 120000000, disk: 1000000 },
            mem_quota: 536870912,
            disk_quota: 1073741824,
          },
        ],
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/routes`,
      { resources: [{ guid: 'route-guid', url: 'demo.example.com' }] },
    ],
    [
      `curl /v3/service_credential_bindings?app_guids=${APP_GUID}&per_page=5000`,
      {
        resources: [
          {
            guid: 'binding-guid',
            name: 'db',
            type: 'app',
            relationships: { service_instance: { data: { guid: SI_GUID } } },
          },
        ],
      },
    ],
    [
      `curl /v3/service_instances?guids=${SI_GUID}&fields%5Bservice_plan%5D=name&per_page=5000`,
      {
        resources: [
          {
            guid: SI_GUID,
            name: 'db-instance',
            type: 'managed',
            tags: ['database'],
            last_operation: { state: 'succeeded' },
            relationships: { service_plan: { data: { guid: PLAN_GUID } } },
          },
        ],
        included: { service_plans: [{ guid: PLAN_GUID, name: 'hdi-shared' }] },
      },
    ],
    [`curl /v3/apps/${APP_GUID}/ssh_enabled`, { enabled: false }],
    [
      `curl /v3/apps/${APP_GUID}/droplets/current`,
      {
        guid: 'droplet-guid',
        stack: 'cflinuxfs4',
        buildpacks: [
          { name: 'nodejs_buildpack', version: '1.8.0', detect_output: 'nodejs 22.11.0' },
        ],
      },
    ],
    [
      `curl /v3/audit_events?target_guids=${APP_GUID}&types=audit.app.process.crash&order_by=-created_at&per_page=20`,
      { resources: [] },
    ],
    [
      `curl /v3/deployments?app_guids=${APP_GUID}&order_by=-created_at&per_page=1`,
      {
        resources: [
          {
            guid: 'dep-guid',
            status: { value: 'FINALIZED', reason: 'DEPLOYED' },
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
        ],
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/tasks?order_by=-created_at&per_page=100`,
      {
        resources: [
          {
            guid: 'task-guid',
            name: 'db-deployer',
            state: 'FAILED',
            command: 'cds deploy',
            result: { failure_reason: 'SQL error 258' },
          },
        ],
      },
    ],
    [
      `curl /v3/builds?app_guids=${APP_GUID}&order_by=-created_at&per_page=20`,
      { resources: [{ guid: 'build-guid', state: 'STAGED', error: null }] },
    ],
    [
      `curl /v3/apps/${APP_GUID}/packages?order_by=-created_at`,
      { resources: [{ guid: 'pkg-guid', state: 'READY', type: 'bits' }] },
    ],
    [
      `curl /v3/apps/${APP_GUID}/droplets?order_by=-created_at`,
      {
        resources: [
          { guid: 'droplet-guid', stack: 'cflinuxfs4', buildpacks: [{ name: 'nodejs_buildpack' }] },
        ],
      },
    ],
    [
      `curl /v3/apps/${APP_GUID}/revisions?per_page=100`,
      { resources: [{ guid: 'rev-guid', version: 1 }] },
    ],
    [`curl /v3/apps/${APP_GUID}/revisions/deployed`, { guid: 'rev-guid', version: 1 }],
    [
      `curl /v3/apps/${APP_GUID}/sidecars`,
      { resources: [{ name: 'agent', memory_in_mb: 64, process_types: ['web'] }] },
    ],
    [
      `curl /v3/audit_events?target_guids=${APP_GUID}&order_by=-created_at&per_page=100`,
      {
        resources: [
          {
            guid: 'event-guid',
            type: 'audit.app.update',
            created_at: '2026-01-01T00:00:00Z',
            data: { password: 'secret' },
          },
        ],
      },
    ],
    [
      'logs demo --recent',
      '2026-01-01T00:00:00Z [APP/PROC/WEB/0] Authorization: Bearer opaqueTOKENvalue123',
    ],
    ['curl /v3/environment_variable_groups/running', { name: 'running', var: { GLOBAL: 'x' } }],
    ['curl /v3/environment_variable_groups/staging', { name: 'staging', var: { STAGE: 'y' } }],
  ]);
}
