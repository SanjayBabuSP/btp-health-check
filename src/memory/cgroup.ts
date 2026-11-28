import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../utils';

export interface MemoryLimit {
  limitBytes?: number;
  usageBytes?: number;
  source: string;
}

export interface LimitDetectionOptions {
  cgroupRoot?: string;
  env?: NodeJS.ProcessEnv;
  vcapApplication?: Record<string, unknown>;
  readFile?: (file: string) => string;
}

const UNLIMITED = 1e15;

/** Detects the effective memory limit from cgroup v2, cgroup v1, CF and VCAP. */
export function detectMemoryLimit(options: LimitDetectionOptions = {}): MemoryLimit {
  const cgroupRoot = options.cgroupRoot ?? '/sys/fs/cgroup';
  const env = options.env ?? process.env;
  const readFile = options.readFile ?? ((file: string) => readFileSync(file, 'utf8'));
  const fromEnv = memoryFromEnvironment(env, options.vcapApplication);

  if (fromEnv.limitBytes !== undefined) {
    return fromEnv;
  }

  const v2Limit = readMemoryFile(readFile, path.join(cgroupRoot, 'memory.max'));
  const v2Usage = readMemoryFile(readFile, path.join(cgroupRoot, 'memory.current'));

  if (v2Limit !== undefined) {
    return {
      limitBytes: parseLimitValue(v2Limit),
      usageBytes: parseLimitValue(v2Usage),
      source: 'cgroup-v2',
    };
  }

  const v1Limit = readMemoryFile(
    readFile,
    path.join(cgroupRoot, 'memory', 'memory.limit_in_bytes')
  );
  const v1Usage = readMemoryFile(
    readFile,
    path.join(cgroupRoot, 'memory', 'memory.usage_in_bytes')
  );

  if (v1Limit !== undefined) {
    return {
      limitBytes: parseLimitValue(v1Limit),
      usageBytes: parseLimitValue(v1Usage),
      source: 'cgroup-v1',
    };
  }

  return { source: 'none' };
}

/** Parses "max", plain bytes and suffixes such as 512M or 1G. */
export function parseLimitValue(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const trimmed = value.trim();

  if (!trimmed || trimmed === 'max' || trimmed === '-1') {
    return undefined;
  }

  const match = trimmed.match(/^([\d.]+)\s*([KMGT]?)B?$/i);

  if (!match) {
    return undefined;
  }

  const amount = Number(match[1]);
  const unit = (match[2] ?? '').toUpperCase();
  const factor =
    unit === 'T'
      ? 1024 ** 4
      : unit === 'G'
        ? 1024 ** 3
        : unit === 'M'
          ? 1024 ** 2
          : unit === 'K'
            ? 1024
            : 1;
  const bytes = Math.round(amount * factor);

  return Number.isFinite(bytes) && bytes > 0 && bytes < UNLIMITED ? bytes : undefined;
}

/** Reads `--max-old-space-size` from a command line or `NODE_OPTIONS`. */
export function parseMaxOldSpaceSize(text: string | undefined): number | undefined {
  if (!text) {
    return undefined;
  }

  const match = text.match(/--max-old-space-size(?:=|\s+)(\d+)\b/);
  return match?.[1] ? Number(match[1]) : undefined;
}

/** Reads `--max-old-space-size` from a Node execArgv array. */
export function maxOldSpaceSizeMb(execArgv: string[] = process.execArgv): number | undefined {
  return parseMaxOldSpaceSize(execArgv.join(' '));
}

/** Recommends a V8 old-space size and container size for a memory limit. */
export function recommendMemory(limitBytes?: number): {
  recommendedMaxOldSpaceMb: number;
  recommendedContainerMemoryMb: number;
  command: string;
} {
  const effectiveLimit = limitBytes ?? 512 * 1024 * 1024;
  const maxOldSpaceMb = Math.max(64, Math.floor((effectiveLimit / 1024 ** 2) * 0.75));
  const containerMb = Math.ceil(effectiveLimit / 1024 ** 2);

  return {
    recommendedMaxOldSpaceMb: maxOldSpaceMb,
    recommendedContainerMemoryMb: containerMb,
    command: `node --max-old-space-size=${maxOldSpaceMb}`,
  };
}

/**
 * Recommends container and old-space sizes from an observed peak RSS. The
 * container keeps about 30% headroom above peak; V8 old space gets 75% of the
 * container so Buffers, code space, stacks and native memory fit.
 */
export function recommendMemoryFromPeak(
  peakRssBytes: number | undefined,
  currentLimitBytes?: number
): {
  recommendedMaxOldSpaceMb: number;
  recommendedContainerMemoryMb: number;
  command: string;
  currentLimitBytes?: number;
} {
  if (peakRssBytes === undefined || !Number.isFinite(peakRssBytes) || peakRssBytes <= 0) {
    return { ...recommendMemory(currentLimitBytes), currentLimitBytes };
  }

  const peakMb = Math.ceil(peakRssBytes / 1024 ** 2);
  const growthMb = Math.ceil((peakMb * 1.3) / 64) * 64;
  const currentMb = currentLimitBytes ? Math.ceil(currentLimitBytes / 1024 ** 2) : undefined;
  const containerMb = Math.max(growthMb, currentMb ?? 0, 64);
  const maxOldSpaceMb = Math.max(64, Math.floor(containerMb * 0.75));

  return {
    recommendedMaxOldSpaceMb: maxOldSpaceMb,
    recommendedContainerMemoryMb: containerMb,
    command: `node --max-old-space-size=${maxOldSpaceMb}`,
    currentLimitBytes,
  };
}

function memoryFromEnvironment(
  env: NodeJS.ProcessEnv,
  vcapApplication: Record<string, unknown> | undefined
): MemoryLimit {
  const memoryLimit = parseLimitValue(env.MEMORY_LIMIT);

  if (memoryLimit !== undefined) {
    return { limitBytes: memoryLimit, source: 'MEMORY_LIMIT' };
  }

  const memoryAvailable = parseLimitValue(env.MEMORY_AVAILABLE);

  if (memoryAvailable !== undefined) {
    return { limitBytes: memoryAvailable, source: 'MEMORY_AVAILABLE' };
  }

  const vcap = vcapApplication ?? parseVcapApplication(env.VCAP_APPLICATION);
  const limits = isRecord(vcap?.limits) ? vcap.limits : undefined;

  if (limits && typeof limits.mem === 'number' && limits.mem > 0) {
    return { limitBytes: limits.mem * 1024 * 1024, source: 'VCAP_APPLICATION' };
  }

  return { source: 'none' };
}

function parseVcapApplication(value: string | undefined): Record<string, unknown> | undefined {
  if (!value) {
    return undefined;
  }

  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function readMemoryFile(readFile: (file: string) => string, file: string): string | undefined {
  try {
    return readFile(file).trim();
  } catch {
    return undefined;
  }
}
