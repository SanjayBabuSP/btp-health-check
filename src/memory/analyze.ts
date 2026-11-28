import { formatBytes, formatPercent } from '../utils';
import { detectMemoryLimit, maxOldSpaceSizeMb, recommendMemory } from './cgroup';
import type {
  CfAppInfo,
  MemoryAnalysis,
  MemoryFinding,
  MemoryRecommendation,
  MemorySample,
} from './types';

export interface ExplainCfOptions {
  appText?: string;
  eventsText?: string;
  limitBytes?: number;
  env?: NodeJS.ProcessEnv;
  execArgv?: string[];
}

/** Builds a memory sample for the current process or an injected test process. */
export function sampleMemory(
  options: {
    limitBytes?: number;
    usageBytes?: number;
    source?: string;
    now?: Date;
    memoryUsage?: () => NodeJS.MemoryUsage;
    execArgv?: string[];
    env?: NodeJS.ProcessEnv;
  } = {}
): MemorySample {
  const usage = (options.memoryUsage ?? process.memoryUsage)();
  const detected =
    options.limitBytes !== undefined
      ? { limitBytes: options.limitBytes, source: options.source ?? 'configured' }
      : detectMemoryLimit({ env: options.env });
  const limitBytes = options.limitBytes ?? detected.limitBytes;

  return {
    timestamp: (options.now ?? new Date()).toISOString(),
    rssBytes: usage.rss,
    heapUsedBytes: usage.heapUsed,
    heapTotalBytes: usage.heapTotal,
    externalBytes: usage.external,
    arrayBuffersBytes: usage.arrayBuffers,
    limitBytes,
    usageRatio: limitBytes && limitBytes > 0 ? usage.rss / limitBytes : undefined,
    maxOldSpaceSizeMb: maxOldSpaceSizeMb(options.execArgv),
    source: options.source ?? detected.source,
  };
}

/** Explains an exit-137 crash from `cf app` and `cf events` output. */
export function explainCfCrash(options: ExplainCfOptions = {}): MemoryAnalysis {
  const app = options.appText ? parseCfApp(options.appText) : undefined;
  const findings: MemoryFinding[] = [];
  const limitBytes =
    options.limitBytes ?? (app?.memoryMb !== undefined ? app.memoryMb * 1024 ** 2 : undefined);
  const events = options.eventsText ?? '';

  if (/out of memory|oom|exit status 137|137/i.test(events)) {
    findings.push({
      severity: 'error',
      code: 'container-memory-quota',
      message: 'Cloud Foundry shows an out-of-memory kill (exit status 137).',
      hint: 'The container, not necessarily the V8 heap, hit its memory quota. Check RSS, native memory and container sizing.',
    });
  }

  if (/crash/i.test(events) && !/out of memory|137/i.test(events)) {
    findings.push({
      severity: 'warning',
      code: 'crash-without-oom-marker',
      message: 'The app crashed without an explicit out-of-memory marker in the supplied events.',
      hint: 'Check application logs for an uncaught exception before increasing memory.',
    });
  }

  const maxOldSpace = options.execArgv ? maxOldSpaceSizeMb(options.execArgv) : undefined;

  if (
    maxOldSpace !== undefined &&
    limitBytes !== undefined &&
    maxOldSpace * 1024 ** 2 > limitBytes
  ) {
    findings.push({
      severity: 'error',
      code: 'v8-limit-exceeds-container',
      message: `--max-old-space-size=${maxOldSpace} is larger than the container limit (${formatBytes(limitBytes)}).`,
      hint: 'V8 can grow past the container quota and be killed. Set the heap limit below the container limit.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      severity: 'info',
      code: 'no-memory-evidence',
      message: 'No out-of-memory evidence was found in the supplied Cloud Foundry data.',
    });
  }

  return {
    status: findings.some((finding) => finding.severity === 'error')
      ? 'fail'
      : findings.some((finding) => finding.severity === 'warning')
        ? 'warn'
        : 'pass',
    findings,
    recommendation: recommendMemory(limitBytes),
    app,
  };
}

/** Analyses a live memory sample against the detected container limit. */
export function analyzeMemorySample(
  sample: MemorySample,
  options: { warnAt?: number[] } = {}
): MemoryAnalysis {
  const findings: MemoryFinding[] = [];
  const thresholds = [...(options.warnAt ?? [0.8, 0.9])].sort((left, right) => left - right);
  const ratio = sample.usageRatio;
  const limitBytes = sample.limitBytes;

  if (limitBytes === undefined) {
    findings.push({
      severity: 'info',
      code: 'no-container-limit',
      message: 'No cgroup or Cloud Foundry memory limit was detected.',
      hint: 'Run inside the container or set MEMORY_LIMIT to get quota-aware advice.',
    });
  } else if (ratio !== undefined) {
    const threshold = thresholds.filter((entry) => ratio >= entry).at(-1);

    if (threshold !== undefined) {
      findings.push({
        severity: threshold >= 0.9 ? 'error' : 'warning',
        code: threshold >= 0.9 ? 'memory-critical' : 'memory-high',
        message: `RSS is ${formatPercent(ratio)} of the ${formatBytes(limitBytes)} container limit.`,
        hint: 'Reduce retained data, lower the V8 heap limit, or increase the container memory quota.',
      });
    } else {
      findings.push({
        severity: 'info',
        code: 'memory-ok',
        message: `RSS is ${formatPercent(ratio)} of the ${formatBytes(limitBytes)} container limit.`,
      });
    }
  }

  if (
    sample.maxOldSpaceSizeMb !== undefined &&
    limitBytes !== undefined &&
    sample.maxOldSpaceSizeMb * 1024 ** 2 > limitBytes
  ) {
    findings.push({
      severity: 'error',
      code: 'v8-limit-exceeds-container',
      message: `--max-old-space-size=${sample.maxOldSpaceSizeMb} is larger than the container limit.`,
      hint: 'Lower the V8 heap limit so V8 GCs before the container is killed.',
    });
  }

  const nativeBytes = sample.externalBytes + sample.arrayBuffersBytes;

  if (limitBytes !== undefined && nativeBytes / limitBytes > 0.3) {
    findings.push({
      severity: 'warning',
      code: 'native-memory-high',
      message: `External and ArrayBuffer memory is ${formatBytes(nativeBytes)} (${formatPercent(
        nativeBytes / limitBytes
      )} of the container limit).`,
      hint: 'Heap snapshots do not show Buffer and native memory; inspect large payloads, streams and caches.',
    });
  }

  if (sample.heapTotalBytes > 0 && sample.heapUsedBytes / sample.heapTotalBytes > 0.9) {
    findings.push({
      severity: 'warning',
      code: 'heap-pressure',
      message: `Heap is ${formatPercent(sample.heapUsedBytes / sample.heapTotalBytes)} full.`,
      hint: 'Take a heap snapshot and look for retained objects before increasing the limit.',
    });
  }

  return {
    status: findings.some((finding) => finding.severity === 'error')
      ? 'fail'
      : findings.some((finding) => finding.severity === 'warning')
        ? 'warn'
        : 'pass',
    findings,
    recommendation: recommendMemory(limitBytes),
  };
}

/** Parses the memory, disk, instance and buildpack lines from `cf app`. */
export function parseCfApp(text: string): CfAppInfo {
  const info: CfAppInfo = {};
  const memory = text.match(/memory:\s*([\d.]+)\s*([MG])/i);
  const disk = text.match(/disk:\s*([\d.]+)\s*([MG])/i);
  const instances = text.match(/instances:\s*(\d+\/\d+)/i);
  const buildpacks = text.match(/buildpacks:\s*(.+)/i);
  const stack = text.match(/stack:\s*(.+)/i);

  if (memory) {
    info.memoryMb = Number(memory[1]) * (memory[2]?.toUpperCase() === 'G' ? 1024 : 1);
  }

  if (disk) {
    info.diskMb = Number(disk[1]) * (disk[2]?.toUpperCase() === 'G' ? 1024 : 1);
  }

  if (instances) {
    info.instances = instances[1];
  }

  if (buildpacks) {
    info.buildpacks = buildpacks[1]?.split(',').map((entry) => entry.trim()) ?? [];
  }

  if (stack) {
    info.stack = stack[1]?.trim();
  }

  return info;
}

/** Renders a memory analysis for the terminal. */
export function renderMemoryAnalysis(
  sample: MemorySample | undefined,
  analysis: MemoryAnalysis
): string {
  const lines = ['Memory guard report', `Status: ${analysis.status.toUpperCase()}`, ''];

  if (sample) {
    lines.push(
      `RSS:          ${formatBytes(sample.rssBytes)}${sample.usageRatio !== undefined ? ` (${formatPercent(sample.usageRatio)} of limit)` : ''}`,
      `Heap used:    ${formatBytes(sample.heapUsedBytes)} / ${formatBytes(sample.heapTotalBytes)}`,
      `External:     ${formatBytes(sample.externalBytes)}`,
      `ArrayBuffers: ${formatBytes(sample.arrayBuffersBytes)}`,
      `Limit:        ${formatBytes(sample.limitBytes)} (${sample.source ?? 'unknown source'})`,
      `V8 old space: ${sample.maxOldSpaceSizeMb !== undefined ? `${sample.maxOldSpaceSizeMb} MB` : 'not set'}`,
      ''
    );
  }

  for (const finding of analysis.findings) {
    lines.push(`[${finding.severity}] ${finding.message}`);

    if (finding.hint) {
      lines.push(`  ${finding.hint}`);
    }
  }

  lines.push(
    '',
    `Recommended: ${analysis.recommendation.command} with container memory ${analysis.recommendation.recommendedContainerMemoryMb} MB`
  );

  return `${lines.join('\n')}\n`;
}

/** Re-exported for callers that want to format the recommendation directly. */
export function formatRecommendation(recommendation: MemoryRecommendation): string {
  return `${recommendation.command} (container memory ${recommendation.recommendedContainerMemoryMb} MB)`;
}
