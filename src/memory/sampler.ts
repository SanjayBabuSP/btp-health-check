import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeHeapSnapshot } from 'node:v8';
import type { Logger, MemoryGuardOptions } from '../types';
import { analyzeMemorySample, sampleMemory } from './analyze';
import type { MemorySample } from './types';

export interface MemoryGuardHandle {
  stop(): void;
  latest(): MemorySample | undefined;
}

const defaultLogger: Logger = {
  debug: () => undefined,
  info: (message) => process.stderr.write(`${message}\n`),
  warn: (message) => process.stderr.write(`${message}\n`),
  error: (message) => process.stderr.write(`${message}\n`),
};

/**
 * Starts the runtime memory sampler. It warns before the container limit is
 * reached and can write a V8 heap snapshot when a threshold is crossed.
 */
export function startMemoryGuard(options: MemoryGuardOptions = {}): MemoryGuardHandle {
  const intervalMs = options.intervalMs ?? 15000;
  const thresholds = [...(options.warnAt ?? [0.8, 0.9])].sort((left, right) => left - right);
  const logger = options.logger ?? defaultLogger;
  const warned = new Set<number>();
  let latest: MemorySample | undefined;
  let snapshotWritten = false;

  const tick = (): void => {
    latest = sampleMemory({
      limitBytes: options.limitBytes,
      env: process.env,
      execArgv: process.execArgv,
    });
    const analysis = analyzeMemorySample(latest, { warnAt: thresholds });

    for (const finding of analysis.findings) {
      if (finding.code === 'memory-high' || finding.code === 'memory-critical') {
        const threshold = thresholds.filter((entry) => (latest?.usageRatio ?? 0) >= entry).at(-1);

        if (threshold !== undefined && !warned.has(threshold)) {
          warned.add(threshold);
          logger.warn(`[btp-health-check] ${finding.message} ${finding.hint ?? ''}`.trim());
        }
      }
    }

    if (
      options.heapSnapshot === true &&
      !snapshotWritten &&
      latest.usageRatio !== undefined &&
      latest.usageRatio >= thresholds[thresholds.length - 1]!
    ) {
      snapshotWritten = true;
      writeSnapshot(options.heapSnapshotPath, logger);
    }

    options.onSample?.(latest);
  };

  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();

  return {
    stop: () => clearInterval(timer),
    latest: () => latest,
  };
}

function writeSnapshot(customPath: string | undefined, logger: Logger): void {
  const file =
    customPath ??
    path.join(
      tmpdir(),
      `btp-health-check-${process.pid}-${new Date().toISOString().replace(/[:.]/g, '-')}.heapsnapshot`
    );

  try {
    writeHeapSnapshot(file);
    logger.info(`[btp-health-check] wrote heap snapshot to ${file}`);
  } catch (error) {
    logger.error(
      `[btp-health-check] could not write heap snapshot: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
