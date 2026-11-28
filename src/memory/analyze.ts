import { formatBytes, formatPercent } from '../utils';
import {
  detectMemoryLimit,
  maxOldSpaceSizeMb,
  parseMaxOldSpaceSize,
  recommendMemory,
  recommendMemoryFromPeak,
} from './cgroup';
import { classifyCrashEvents, classifyCrashLogs, mergeClassifications } from './crash';
import type {
  CfAppInfo,
  CrashClassification,
  CrashEventEvidence,
  MemoryAnalysis,
  MemoryFinding,
  MemoryRecommendation,
  MemorySample,
  MemoryVerdict,
  ProcessUsageEvidence,
} from './types';

export interface ExplainCfOptions {
  appName?: string;
  appText?: string;
  eventsText?: string;
  logs?: string;
  events?: CrashEventEvidence[];
  limitBytes?: number;
  heapLimitMb?: number;
  heapLimitSource?: string;
  processCommand?: string;
  nodeOptions?: string;
  usage?: ProcessUsageEvidence[];
  observedRssMb?: number;
  now?: Date;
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

/**
 * Explains a memory failure from structured CF evidence. Text is only parsed
 * when no structured `events` or process stats are available.
 */
export function explainCfCrash(options: ExplainCfOptions = {}): MemoryAnalysis {
  const app = options.appText ? parseCfApp(options.appText) : undefined;
  const findings: MemoryFinding[] = [];
  const limitBytes =
    options.limitBytes ?? (app?.memoryMb !== undefined ? app.memoryMb * 1024 ** 2 : undefined);
  const fromCommand = parseMaxOldSpaceSize(options.processCommand);
  const fromNodeOptions = parseMaxOldSpaceSize(options.nodeOptions);
  const heapLimitMb = options.heapLimitMb ?? fromCommand ?? fromNodeOptions;
  const heapLimitSource =
    options.heapLimitSource ??
    (fromCommand !== undefined
      ? 'process.command'
      : fromNodeOptions !== undefined
        ? 'NODE_OPTIONS'
        : undefined);
  const crashes = mergeClassifications(
    classifyCrashEvents(options.events ?? []),
    classifyCrashLogs(`${options.eventsText ?? ''}\n${options.logs ?? ''}`)
  );
  const observedPeakRssBytes = readPeakRss(options.usage, options.observedRssMb);
  const restartLoop = detectRestartLoop(options.usage, crashes);
  const containerOom = crashes.find((entry) => entry.class === 'container-oom');
  const heapOom = crashes.find((entry) => entry.class === 'v8-heap-oom');
  const appError = crashes.find((entry) => entry.class === 'app-error');
  const healthCheck = crashes.find((entry) => entry.class === 'health-check-failure');

  if (containerOom) {
    findings.push({
      severity: 'error',
      code: 'container-memory-quota',
      message: `Cloud Foundry recorded ${containerOom.count} container out-of-memory kill(s)${when(containerOom.lastAt)}.`,
      hint: 'The container hit its memory quota. Check RSS, native memory and container sizing before the V8 heap.',
    });
  }

  if (heapOom) {
    findings.push({
      severity: 'error',
      code: 'v8-heap-oom',
      message: `V8 reported ${heapOom.count} heap out-of-memory failure(s)${when(heapOom.lastAt)}.`,
      hint: 'The V8 old space hit its limit. Raise --max-old-space-size or find the leak; the container quota is not necessarily the limit.',
    });
  }

  if (appError) {
    findings.push({
      severity: 'warning',
      code: 'app-error-crash',
      message: `The app exited with ${appError.count} non-memory error(s)${when(appError.lastAt)}.`,
      hint: 'Read the application logs for the uncaught exception or health-check failure before increasing memory.',
    });
  }

  if (healthCheck) {
    findings.push({
      severity: 'warning',
      code: 'health-check-failure',
      message: `Cloud Foundry recorded ${healthCheck.count} failed health-check crash(es)${when(healthCheck.lastAt)}.`,
      hint: 'Check the health-check type, endpoint and timeout. A process check does not prove the app can serve requests.',
    });
  }

  if (restartLoop && !containerOom && !heapOom) {
    findings.push({
      severity: 'error',
      code: 'restart-loop',
      message: 'All instances have a short uptime and crash evidence is present.',
      hint: 'This is a restart loop, not necessarily memory. Check app errors and the health-check settings.',
    });
  }

  if (
    heapLimitMb !== undefined &&
    limitBytes !== undefined &&
    heapLimitMb * 1024 ** 2 > limitBytes
  ) {
    findings.push({
      severity: 'error',
      code: 'v8-limit-exceeds-container',
      message: `--max-old-space-size=${heapLimitMb} is larger than the container limit (${formatBytes(limitBytes)}).`,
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

  const verdict = chooseVerdict({
    containerOom,
    heapOom,
    appError,
    healthCheck,
    restartLoop,
    heapLimitMb,
    limitBytes,
  });
  const recommendation = recommendForVerdict({
    verdict,
    observedPeakRssBytes,
    limitBytes,
    heapLimitMb,
  });

  return {
    status: findings.some((finding) => finding.severity === 'error')
      ? 'fail'
      : findings.some((finding) => finding.severity === 'warning')
        ? 'warn'
        : 'pass',
    findings,
    recommendation,
    app,
    verdict,
    evidence: crashes.flatMap((entry) => entry.evidence).slice(0, 12),
    crashes,
    observedPeakRssBytes,
    heapLimitMb,
    heapLimitSource,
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

  if (analysis.verdict) {
    lines.push(
      `Verdict: ${analysis.verdict.summary}`,
      `Confidence: ${analysis.verdict.confidence}`,
      ''
    );
  }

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

  if (analysis.observedPeakRssBytes !== undefined) {
    lines.push(`Observed peak RSS: ${formatBytes(analysis.observedPeakRssBytes)}`);
  }

  if (analysis.heapLimitMb !== undefined) {
    lines.push(
      `Configured heap limit: ${analysis.heapLimitMb} MB (${analysis.heapLimitSource ?? 'remote app'})`
    );
  }

  if (analysis.observedPeakRssBytes !== undefined || analysis.heapLimitMb !== undefined) {
    lines.push('');
  }

  for (const finding of analysis.findings) {
    lines.push(`[${finding.severity}] ${finding.message}`);

    if (finding.hint) {
      lines.push(`  ${finding.hint}`);
    }
  }

  if (analysis.crashes?.length) {
    lines.push('', 'Crash evidence:');

    for (const crash of analysis.crashes) {
      lines.push(
        `- ${crash.class}: ${crash.count}${crash.lastAt ? ` (last ${crash.lastAt})` : ''}`
      );
    }
  }

  if (analysis.evidence?.length) {
    lines.push('', 'Evidence:');

    for (const entry of analysis.evidence) {
      lines.push(`- ${entry}`);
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

function chooseVerdict(input: {
  containerOom?: CrashClassification;
  heapOom?: CrashClassification;
  appError?: CrashClassification;
  healthCheck?: CrashClassification;
  restartLoop: boolean;
  heapLimitMb?: number;
  limitBytes?: number;
}): MemoryVerdict {
  if (input.containerOom && input.heapOom) {
    const containerLast = input.containerOom.lastAt ?? '';
    const heapLast = input.heapOom.lastAt ?? '';
    const chosen = heapLast.localeCompare(containerLast) > 0 ? 'v8-heap-oom' : 'container-oom';
    return chosen === 'v8-heap-oom'
      ? {
          class: 'v8-heap-oom',
          summary: 'V8 reached its heap limit; the container was not the first limit.',
          confidence: 'high',
        }
      : {
          class: 'container-oom',
          summary: 'The container hit its memory quota.',
          confidence: 'high',
        };
  }

  if (input.containerOom) {
    return {
      class: 'container-oom',
      summary: 'The container hit its memory quota (exit 137 / out of memory).',
      confidence: 'high',
    };
  }

  if (input.heapOom) {
    return {
      class: 'v8-heap-oom',
      summary: 'V8 reached its old-space limit (exit 134 / heap out of memory).',
      confidence: 'high',
    };
  }

  if (input.restartLoop) {
    return {
      class: 'restart-loop',
      summary: 'The app is restarting repeatedly without an OOM marker.',
      confidence: 'medium',
    };
  }

  if (input.healthCheck) {
    return {
      class: 'health-check-failure',
      summary: 'The app is being killed by a failing health check.',
      confidence: 'medium',
    };
  }

  if (input.appError) {
    return {
      class: 'app-error',
      summary: 'The app exited because of an application error, not necessarily memory.',
      confidence: 'medium',
    };
  }

  return {
    class: 'no-evidence',
    summary: 'No crash or memory pressure evidence was found.',
    confidence: 'low',
  };
}

function recommendForVerdict(input: {
  verdict: MemoryVerdict;
  observedPeakRssBytes?: number;
  limitBytes?: number;
  heapLimitMb?: number;
}): MemoryRecommendation {
  const byPeak = recommendMemoryFromPeak(input.observedPeakRssBytes, input.limitBytes);
  const limitMb = input.limitBytes ? Math.ceil(input.limitBytes / 1024 ** 2) : undefined;

  if (input.verdict.class === 'container-oom' && limitMb !== undefined) {
    const heap =
      input.heapLimitMb === undefined || input.heapLimitMb > limitMb * 0.8
        ? Math.max(64, Math.floor(limitMb * 0.75))
        : input.heapLimitMb;

    return {
      currentLimitBytes: input.limitBytes,
      recommendedMaxOldSpaceMb: heap,
      recommendedContainerMemoryMb: Math.max(limitMb, byPeak.recommendedContainerMemoryMb),
      command: `node --max-old-space-size=${heap}`,
    };
  }

  if (input.verdict.class === 'v8-heap-oom' && limitMb !== undefined) {
    const currentHeap = input.heapLimitMb;
    const safeMax = Math.max(64, Math.floor(limitMb * 0.75));
    const targetHeap =
      currentHeap === undefined
        ? safeMax
        : Math.max(currentHeap, Math.min(safeMax, currentHeap + 128));

    return {
      currentLimitBytes: input.limitBytes,
      recommendedMaxOldSpaceMb: targetHeap,
      recommendedContainerMemoryMb: limitMb,
      command: `node --max-old-space-size=${targetHeap}`,
    };
  }

  return byPeak;
}

function readPeakRss(
  usage: ProcessUsageEvidence[] | undefined,
  observedRssMb: number | undefined
): number | undefined {
  const peak = (usage ?? [])
    .map((entry) => entry.memBytes)
    .filter((value): value is number => typeof value === 'number' && value > 0)
    .reduce<number | undefined>(
      (max, value) => (max === undefined ? value : Math.max(max, value)),
      undefined
    );

  if (observedRssMb !== undefined && Number.isFinite(observedRssMb)) {
    const observed = observedRssMb * 1024 ** 2;
    return peak === undefined ? observed : Math.max(peak, observed);
  }

  return peak;
}

function detectRestartLoop(
  usage: ProcessUsageEvidence[] | undefined,
  crashes: CrashClassification[]
): boolean {
  if (!usage?.length) {
    return false;
  }

  const shortUptimes = usage.every(
    (entry) => entry.uptimeSeconds !== undefined && entry.uptimeSeconds < 600
  );

  return shortUptimes && crashes.length > 0;
}

function when(lastAt: string | undefined): string {
  return lastAt ? ` (last ${lastAt})` : '';
}
