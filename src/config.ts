import { CONFIG_KEY, DEFAULT_HEALTH_ENDPOINT } from './meta';
import type { CdsRuntime } from './types';
import { isRecord } from './utils';

/** Runtime options for the in-container memory sampler. */
export interface MemoryGuardConfig {
  /** Sampling interval in milliseconds. Defaults to 15000. */
  intervalMs?: number;
  /** Warning thresholds as ratios of the container limit. Defaults to [0.8, 0.9]. */
  warnAt?: number[];
  /** Write a V8 heap snapshot when a threshold is crossed. Off by default. */
  heapSnapshot?: boolean;
  /** Snapshot destination. Defaults to the OS temp directory. */
  heapSnapshotPath?: string;
}

/**
 * Configuration contract for the CAP plugin and the health endpoint.
 *
 * Add the settings your plugin needs here, give each one a safe default in
 * {@link DEFAULTS}, and read them through {@link getConfig}.
 */
export interface PluginConfig {
  /** Master switch. When false the plugin logs and registers nothing. */
  enabled: boolean;
  /** Enable the dev-only mocked-user switcher. Defaults to true. */
  devUsers: boolean;
  /** Dev endpoint for the project report, or false to disable it. */
  healthEndpoint: string | false;
  /** Optional production-safe readiness endpoint, or false to disable it. */
  readinessEndpoint: string | false;
  /** Runtime memory sampler. Off by default. */
  memoryGuard: boolean | MemoryGuardConfig;
  /** Allow the health endpoint when NODE_ENV is production. Defaults to false. */
  exposeHealthInProduction: boolean;
}

export const DEFAULTS: Readonly<PluginConfig> = Object.freeze({
  enabled: true,
  devUsers: true,
  healthEndpoint: DEFAULT_HEALTH_ENDPOINT,
  readinessEndpoint: false,
  memoryGuard: false,
  exposeHealthInProduction: false,
});

/**
 * Reads plugin configuration from CAP and merges it with {@link DEFAULTS}.
 *
 * Precedence, highest first:
 * 1. `BTP_HEALTH_CHECK_*` environment variables
 * 2. `cds.requires.<config-key>` (CAP's conventional plugin location)
 * 3. `cds.<config-key>` (top-level convenience location)
 * 4. {@link DEFAULTS}
 *
 * Configure it in `package.json` or `.cdsrc.json`:
 *
 * ```json
 * { "cds": { "requires": { "btpHealthCheck": { "devUsers": true } } } }
 * ```
 */
export function getConfig(cds: CdsRuntime): PluginConfig {
  const requires = isRecord(cds.env?.requires) ? cds.env.requires : {};
  const root = cds.env as unknown as Record<string, unknown>;
  const fromRequires = (requires as Record<string, unknown>)[CONFIG_KEY];
  const fromRoot = root[CONFIG_KEY];

  const base: PluginConfig = {
    ...DEFAULTS,
    ...readConfigSection(fromRoot),
    ...readConfigSection(fromRequires),
  };
  const environment = readEnvironment();

  return {
    ...base,
    ...environment,
    memoryGuard: mergeMemoryGuard(base.memoryGuard, environment.memoryGuard),
  };
}

function mergeMemoryGuard(
  base: PluginConfig['memoryGuard'],
  override: PluginConfig['memoryGuard'] | undefined
): PluginConfig['memoryGuard'] {
  if (override === undefined) {
    return base;
  }

  if (isRecord(base) && isRecord(override)) {
    return { ...base, ...override };
  }

  return override;
}

function readConfigSection(value: unknown): Partial<PluginConfig> {
  if (!isRecord(value)) {
    return {};
  }

  const section: Partial<PluginConfig> = {};

  if (typeof value.enabled === 'boolean') {
    section.enabled = value.enabled;
  }

  if (typeof value.devUsers === 'boolean') {
    section.devUsers = value.devUsers;
  }

  if (value.healthEndpoint === false) {
    section.healthEndpoint = false;
  } else if (typeof value.healthEndpoint === 'string' && value.healthEndpoint.startsWith('/')) {
    section.healthEndpoint = value.healthEndpoint.trim();
  }

  if (value.readinessEndpoint === false) {
    section.readinessEndpoint = false;
  } else if (
    typeof value.readinessEndpoint === 'string' &&
    value.readinessEndpoint.startsWith('/')
  ) {
    section.readinessEndpoint = value.readinessEndpoint.trim();
  }

  if (typeof value.exposeHealthInProduction === 'boolean') {
    section.exposeHealthInProduction = value.exposeHealthInProduction;
  }

  if (typeof value.memoryGuard === 'boolean') {
    section.memoryGuard = value.memoryGuard;
  } else if (isRecord(value.memoryGuard)) {
    section.memoryGuard = readMemoryGuard(value.memoryGuard);
  }

  return section;
}

function readMemoryGuard(value: Record<string, unknown>): MemoryGuardConfig {
  const config: MemoryGuardConfig = {};

  if (typeof value.intervalMs === 'number' && value.intervalMs >= 1000) {
    config.intervalMs = Math.round(value.intervalMs);
  }

  if (Array.isArray(value.warnAt)) {
    const thresholds = value.warnAt.filter(
      (entry): entry is number => typeof entry === 'number' && entry > 0 && entry < 1
    );

    if (thresholds.length > 0) {
      config.warnAt = thresholds;
    }
  }

  if (typeof value.heapSnapshot === 'boolean') {
    config.heapSnapshot = value.heapSnapshot;
  }

  if (typeof value.heapSnapshotPath === 'string' && value.heapSnapshotPath.trim()) {
    config.heapSnapshotPath = value.heapSnapshotPath.trim();
  }

  return config;
}

function readEnvironment(): Partial<PluginConfig> {
  const section: Partial<PluginConfig> = {};
  const enabled = readBoolean(process.env.BTP_HEALTH_CHECK_ENABLED);
  const devUsers = readBoolean(process.env.BTP_HEALTH_CHECK_DEV_USERS);
  const expose = readBoolean(process.env.BTP_HEALTH_CHECK_EXPOSE_HEALTH);
  const guard = readBoolean(process.env.BTP_HEALTH_CHECK_MEMORY_GUARD);
  const endpoint = process.env.BTP_HEALTH_CHECK_HEALTH_ENDPOINT;
  const readiness = process.env.BTP_HEALTH_CHECK_READINESS_ENDPOINT;

  if (enabled !== undefined) {
    section.enabled = enabled;
  }

  if (devUsers !== undefined) {
    section.devUsers = devUsers;
  }

  if (expose !== undefined) {
    section.exposeHealthInProduction = expose;
  }

  if (guard !== undefined) {
    section.memoryGuard = guard;
  }

  if (endpoint === 'off' || endpoint === 'false') {
    section.healthEndpoint = false;
  } else if (endpoint && endpoint.startsWith('/')) {
    section.healthEndpoint = endpoint;
  }

  if (readiness === 'off' || readiness === 'false') {
    section.readinessEndpoint = false;
  } else if (readiness && readiness.startsWith('/')) {
    section.readinessEndpoint = readiness;
  }

  const interval = Number(process.env.BTP_HEALTH_CHECK_MEMORY_INTERVAL_MS);

  if (Number.isFinite(interval) && interval >= 1000) {
    section.memoryGuard = { intervalMs: Math.round(interval) };
  }

  return section;
}

function readBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (/^(1|true|yes|on)$/i.test(value)) {
    return true;
  }

  if (/^(0|false|no|off)$/i.test(value)) {
    return false;
  }

  return undefined;
}
