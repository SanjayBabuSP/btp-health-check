import { DEFAULTS, getConfig } from '../../src/config';
import { CONFIG_KEY, DEFAULT_HEALTH_ENDPOINT } from '../../src/meta';
import { createMockCds } from '../helpers/mock-cds';

const ENV_KEYS = [
  'BTP_HEALTH_CHECK_ENABLED',
  'BTP_HEALTH_CHECK_DEV_USERS',
  'BTP_HEALTH_CHECK_EXPOSE_HEALTH',
  'BTP_HEALTH_CHECK_MEMORY_GUARD',
  'BTP_HEALTH_CHECK_HEALTH_ENDPOINT',
  'BTP_HEALTH_CHECK_MEMORY_INTERVAL_MS',
  'BTP_HEALTH_CHECK_READINESS_ENDPOINT',
] as const;

describe('getConfig', () => {
  afterEach(() => {
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  it('returns defaults when no configuration is present', () => {
    const { cds } = createMockCds();

    expect(getConfig(cds)).toEqual(DEFAULTS);
    expect(DEFAULTS.healthEndpoint).toBe(DEFAULT_HEALTH_ENDPOINT);
  });

  it('reads a top-level cds.<key> section', () => {
    const { cds } = createMockCds({ root: { [CONFIG_KEY]: { enabled: false } } });

    expect(getConfig(cds).enabled).toBe(false);
  });

  it('reads the conventional cds.requires.<key> section', () => {
    const { cds } = createMockCds({
      requires: { [CONFIG_KEY]: { enabled: false, devUsers: false } },
    });

    expect(getConfig(cds)).toMatchObject({ enabled: false, devUsers: false });
  });

  it('prefers cds.requires over the top-level section', () => {
    const { cds } = createMockCds({
      root: { [CONFIG_KEY]: { enabled: true, devUsers: true } },
      requires: { [CONFIG_KEY]: { enabled: false } },
    });

    expect(getConfig(cds)).toMatchObject({ enabled: false, devUsers: true });
  });

  it('ignores invalid values instead of trusting them', () => {
    const { cds } = createMockCds({
      requires: {
        [CONFIG_KEY]: {
          enabled: 'yes',
          devUsers: 'yes',
          healthEndpoint: 'no-slash',
          exposeHealthInProduction: 'yes',
          memoryGuard: 'on',
        },
      },
    });

    expect(getConfig(cds)).toEqual(DEFAULTS);
  });

  it('ignores non-object configuration sections', () => {
    const { cds } = createMockCds({
      root: { [CONFIG_KEY]: 'invalid' },
      requires: { [CONFIG_KEY]: ['invalid'] },
    });

    expect(getConfig(cds)).toEqual(DEFAULTS);
  });

  it('validates a memory guard object', () => {
    const { cds } = createMockCds({
      requires: {
        [CONFIG_KEY]: {
          memoryGuard: {
            intervalMs: 5000,
            warnAt: [0.7, 2, -1, 0.95],
            heapSnapshot: true,
            heapSnapshotPath: ' /tmp/x ',
          },
          healthEndpoint: false,
        },
      },
    });

    expect(getConfig(cds).memoryGuard).toEqual({
      intervalMs: 5000,
      warnAt: [0.7, 0.95],
      heapSnapshot: true,
      heapSnapshotPath: '/tmp/x',
    });
    expect(getConfig(cds).healthEndpoint).toBe(false);
  });

  it('applies environment overrides last', () => {
    process.env.BTP_HEALTH_CHECK_ENABLED = 'false';
    process.env.BTP_HEALTH_CHECK_DEV_USERS = '0';
    process.env.BTP_HEALTH_CHECK_EXPOSE_HEALTH = 'yes';
    process.env.BTP_HEALTH_CHECK_MEMORY_GUARD = 'true';
    process.env.BTP_HEALTH_CHECK_HEALTH_ENDPOINT = '/custom';
    process.env.BTP_HEALTH_CHECK_READINESS_ENDPOINT = '/ready';
    process.env.BTP_HEALTH_CHECK_MEMORY_INTERVAL_MS = '3000';
    const { cds } = createMockCds({
      requires: { [CONFIG_KEY]: { enabled: true, devUsers: true, memoryGuard: false } },
    });

    expect(getConfig(cds)).toMatchObject({
      enabled: false,
      devUsers: false,
      exposeHealthInProduction: true,
      healthEndpoint: '/custom',
      readinessEndpoint: '/ready',
      memoryGuard: { intervalMs: 3000 },
    });
  });

  it('supports disabling the endpoint through the environment', () => {
    process.env.BTP_HEALTH_CHECK_HEALTH_ENDPOINT = 'off';
    const { cds } = createMockCds();

    expect(getConfig(cds).healthEndpoint).toBe(false);
  });

  it('exposes frozen defaults', () => {
    expect(Object.isFrozen(DEFAULTS)).toBe(true);
  });
});
