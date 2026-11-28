import { createLogger } from '../helpers/mock-cds';
import {
  analyzeMemorySample,
  explainCfCrash,
  formatRecommendation,
  parseCfApp,
  renderMemoryAnalysis,
  sampleMemory,
} from '../../src/memory/analyze';
import {
  detectMemoryLimit,
  maxOldSpaceSizeMb,
  parseLimitValue,
  parseMaxOldSpaceSize,
  recommendMemory,
  recommendMemoryFromPeak,
} from '../../src/memory/cgroup';
import { classifyCrashEvents, classifyCrashLogs } from '../../src/memory/crash';
import { startMemoryGuard } from '../../src/memory/sampler';
import type { MemorySample } from '../../src/memory/types';

function sample(overrides: Partial<MemorySample> = {}): MemorySample {
  return {
    timestamp: '2026-01-01T00:00:00.000Z',
    rssBytes: 100 * 1024 ** 2,
    heapUsedBytes: 50 * 1024 ** 2,
    heapTotalBytes: 100 * 1024 ** 2,
    externalBytes: 5 * 1024 ** 2,
    arrayBuffersBytes: 5 * 1024 ** 2,
    limitBytes: 1024 ** 3,
    usageRatio: 100 / 1024,
    source: 'test',
    ...overrides,
  };
}

describe('cgroup memory detection', () => {
  it('parses limits and suffixes', () => {
    expect(parseLimitValue('max')).toBeUndefined();
    expect(parseLimitValue('-1')).toBeUndefined();
    expect(parseLimitValue('512M')).toBe(512 * 1024 ** 2);
    expect(parseLimitValue('1G')).toBe(1024 ** 3);
    expect(parseLimitValue('1024')).toBe(1024);
    expect(parseLimitValue('nonsense')).toBeUndefined();
    expect(parseLimitValue('999999999999999999')).toBeUndefined();
  });

  it('prefers environment limits and falls back to cgroup v2 and v1', () => {
    expect(detectMemoryLimit({ env: { MEMORY_LIMIT: '256M' } })).toMatchObject({
      limitBytes: 256 * 1024 ** 2,
      source: 'MEMORY_LIMIT',
    });
    expect(
      detectMemoryLimit({
        env: {},
        readFile: (file) =>
          file.endsWith('memory.max')
            ? '1073741824'
            : file.endsWith('memory.current')
              ? '104857600'
              : '',
      })
    ).toMatchObject({ limitBytes: 1024 ** 3, usageBytes: 100 * 1024 ** 2, source: 'cgroup-v2' });
    expect(
      detectMemoryLimit({
        env: {},
        readFile: (file) => {
          if (file.endsWith('memory.limit_in_bytes')) {
            return '536870912';
          }

          if (file.includes('memory')) {
            throw new Error('not v1');
          }

          return '1024';
        },
      })
    ).toMatchObject({ limitBytes: 512 * 1024 ** 2, source: 'cgroup-v1' });
    expect(
      detectMemoryLimit({
        env: {},
        readFile: () => {
          throw new Error('missing');
        },
      })
    ).toEqual({
      source: 'none',
    });
    expect(
      detectMemoryLimit({
        env: { VCAP_APPLICATION: JSON.stringify({ limits: { mem: 2048 } }) },
      })
    ).toMatchObject({ limitBytes: 2048 * 1024 ** 2, source: 'VCAP_APPLICATION' });
  });

  it('reads max-old-space-size and recommends limits', () => {
    expect(maxOldSpaceSizeMb(['--max-old-space-size=256'])).toBe(256);
    expect(maxOldSpaceSizeMb(['--max-old-space-size', '512'])).toBe(512);
    expect(maxOldSpaceSizeMb(['--other'])).toBeUndefined();
    expect(recommendMemory(1024 ** 3)).toMatchObject({
      recommendedMaxOldSpaceMb: 768,
      recommendedContainerMemoryMb: 1024,
      command: 'node --max-old-space-size=768',
    });
    expect(parseMaxOldSpaceSize('node --max-old-space-size=384 server.js')).toBe(384);
    expect(parseMaxOldSpaceSize('NODE_OPTIONS=--max-old-space-size 512')).toBe(512);
    expect(parseMaxOldSpaceSize('--other')).toBeUndefined();
  });

  it('recommends from observed peak RSS with headroom', () => {
    const withLimit = recommendMemoryFromPeak(620 * 1024 ** 2, 1024 ** 3);
    const withoutLimit = recommendMemoryFromPeak(620 * 1024 ** 2);

    expect(withLimit).toMatchObject({
      recommendedMaxOldSpaceMb: 768,
      recommendedContainerMemoryMb: 1024,
      currentLimitBytes: 1024 ** 3,
    });
    expect(withoutLimit.recommendedContainerMemoryMb).toBe(832);
    expect(withoutLimit.recommendedMaxOldSpaceMb).toBe(624);
  });
});

describe('memory sampling and analysis', () => {
  it('samples an injected process', () => {
    const result = sampleMemory({
      memoryUsage: () => ({
        rss: 100,
        heapTotal: 80,
        heapUsed: 40,
        external: 10,
        arrayBuffers: 5,
      }),
      limitBytes: 1000,
      execArgv: ['--max-old-space-size=128'],
      now: new Date('2026-01-01T00:00:00Z'),
    });

    expect(result).toMatchObject({
      rssBytes: 100,
      limitBytes: 1000,
      usageRatio: 0.1,
      maxOldSpaceSizeMb: 128,
    });
  });

  it('finds high memory, excessive V8 limits, native memory and heap pressure', () => {
    const analysis = analyzeMemorySample(
      sample({
        rssBytes: 950 * 1024 ** 2,
        usageRatio: 950 / 1024,
        limitBytes: 1024 ** 3,
        maxOldSpaceSizeMb: 2048,
        externalBytes: 400 * 1024 ** 2,
        heapUsedBytes: 99 * 1024 ** 2,
        heapTotalBytes: 100 * 1024 ** 2,
      })
    );

    expect(analysis.status).toBe('fail');
    expect(analysis.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining([
        'memory-critical',
        'v8-limit-exceeds-container',
        'native-memory-high',
        'heap-pressure',
      ])
    );
  });

  it('handles missing limits and healthy samples', () => {
    const missing = analyzeMemorySample(sample({ limitBytes: undefined, usageRatio: undefined }));
    const healthy = analyzeMemorySample(sample());

    expect(missing.findings[0]?.code).toBe('no-container-limit');
    expect(healthy.findings[0]?.code).toBe('memory-ok');
    expect(healthy.status).toBe('pass');
  });

  it('parses cf app output', () => {
    const info = parseCfApp(`Showing health and status for app demo
instances: 2/2
memory: 512M
disk: 1G
buildpacks: nodejs_buildpack, binary_buildpack
stack: cflinuxfs4`);

    expect(info).toMatchObject({
      instances: '2/2',
      memoryMb: 512,
      diskMb: 1024,
      stack: 'cflinuxfs4',
    });
    expect(info.buildpacks).toEqual(['nodejs_buildpack', 'binary_buildpack']);
  });

  it('explains exit 137, crashes, excessive V8 limits and clean events', () => {
    const oom = explainCfCrash({
      appText: 'memory: 256M\ninstances: 1/1',
      events: [{ createdAt: '2026-01-01T00:00:00Z', exitStatus: 137, reason: 'CRASHED' }],
      heapLimitMb: 512,
    });
    const crash = explainCfCrash({
      events: [{ createdAt: '2026-01-01T00:00:00Z', exitStatus: 1, reason: 'CRASHED' }],
    });
    const clean = explainCfCrash({ eventsText: 'app started' });

    expect(oom.status).toBe('fail');
    expect(oom.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining(['container-memory-quota', 'v8-limit-exceeds-container'])
    );
    expect(oom.verdict?.class).toBe('container-oom');
    expect(crash.findings[0]?.code).toBe('app-error-crash');
    expect(clean.findings[0]?.code).toBe('no-memory-evidence');
  });

  it('F3: GUIDs containing 137 and words like room do not trigger OOM', () => {
    const analysis = explainCfCrash({
      eventsText:
        'Instance guid 137abc-1370-4137-8137-137013701370 is in room 4137; uptime 137000 ms',
      events: [
        {
          guid: '137abc-1370-4137-8137-137013701370',
          createdAt: '2026-01-01T00:00:00Z',
          reason: 'CRASHED',
          exitStatus: 1,
        },
      ],
    });

    expect(analysis.findings.map((finding) => finding.code)).not.toContain(
      'container-memory-quota'
    );
    expect(analysis.verdict?.class).toBe('app-error');
  });

  it('F4: uses the remote process command, not the CLI execArgv', () => {
    const analysis = explainCfCrash({
      processCommand: 'node --max-old-space-size=1024 server.js',
      limitBytes: 512 * 1024 ** 2,
    });

    expect(analysis.heapLimitMb).toBe(1024);
    expect(analysis.heapLimitSource).toBe('process.command');
    expect(analysis.findings.map((finding) => finding.code)).toContain(
      'v8-limit-exceeds-container'
    );
  });

  it('F5: exit 134 is a V8 heap OOM and exit 137 is a container OOM', () => {
    const heap = explainCfCrash({
      events: [{ createdAt: '2026-01-01T00:00:00Z', exitStatus: 134 }],
      limitBytes: 1024 * 1024 ** 2,
      heapLimitMb: 256,
    });
    const container = explainCfCrash({
      events: [{ createdAt: '2026-01-01T00:00:00Z', exitStatus: 137 }],
      limitBytes: 1024 * 1024 ** 2,
    });

    expect(heap.verdict?.class).toBe('v8-heap-oom');
    expect(heap.recommendation.recommendedMaxOldSpaceMb).toBe(384);
    expect(container.verdict?.class).toBe('container-oom');
    expect(container.recommendation.recommendedMaxOldSpaceMb).toBe(768);
  });

  it('F8: suggest uses the observed peak instead of a fixed multiplier', () => {
    const analysis = explainCfCrash({
      usage: [{ memBytes: 620 * 1024 ** 2, memQuotaBytes: 1024 ** 3, uptimeSeconds: 9000 }],
      limitBytes: 1024 ** 3,
    });
    const recommendation = recommendMemoryFromPeak(
      analysis.observedPeakRssBytes,
      analysis.recommendation.currentLimitBytes
    );

    expect(analysis.observedPeakRssBytes).toBe(620 * 1024 ** 2);
    expect(recommendation.recommendedMaxOldSpaceMb).toBe(768);
    expect(recommendation.recommendedContainerMemoryMb).toBe(1024);
  });

  it('parses the cf events exit_status field without misreading GUIDs', () => {
    const analysis = explainCfCrash({
      eventsText:
        '2026-11-27T00:00:00Z app.crash index: 0, reason: CRASHED, exit_description: out of memory, exit_status: 137',
      appText: 'memory: 1024M\ninstances: 1/1',
      observedRssMb: 620,
    });

    expect(analysis.verdict?.class).toBe('container-oom');
    expect(analysis.recommendation.recommendedMaxOldSpaceMb).toBe(768);
  });

  it('classifies crash events and anchored log lines separately', () => {
    const events = classifyCrashEvents([
      { exitStatus: 137, exitDescription: 'out of memory', createdAt: '2026-01-01T00:00:00Z' },
      { exitStatus: 134, createdAt: '2026-01-02T00:00:00Z' },
      { exitStatus: 1, exitDescription: 'failed to start accepting connections' },
    ]);
    const logs = classifyCrashLogs(
      [
        'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory',
        'Exited with status 137',
        'the room is warm',
      ].join('\n')
    );

    expect(events.map((entry) => entry.class)).toEqual(
      expect.arrayContaining(['container-oom', 'v8-heap-oom', 'health-check-failure'])
    );
    expect(logs.map((entry) => entry.class)).toEqual(
      expect.arrayContaining(['v8-heap-oom', 'container-oom'])
    );
    expect(logs.some((entry) => entry.count > 1)).toBe(false);
  });

  it('renders a memory report and recommendation', () => {
    const current = sample();
    const analysis = analyzeMemorySample(current);
    const text = renderMemoryAnalysis(current, analysis);

    expect(text).toContain('Memory guard report');
    expect(text).toContain('RSS:');
    expect(formatRecommendation(analysis.recommendation)).toContain('--max-old-space-size');

    const explained = explainCfCrash({
      events: [{ createdAt: '2026-01-01T00:00:00Z', exitStatus: 137 }],
      limitBytes: 1024 ** 3,
    });
    const explainedText = renderMemoryAnalysis(undefined, explained);
    expect(explainedText).toContain('Verdict:');
    expect(explainedText).toContain('Crash evidence:');
    expect(renderMemoryAnalysis(undefined, analysis)).not.toContain('RSS:');
  });

  it('starts and stops the runtime guard', () => {
    const logger = createLogger();
    const handle = startMemoryGuard({ limitBytes: 1, warnAt: [0.8], logger, intervalMs: 100000 });

    expect(handle.latest()).toBeDefined();
    expect(logger.warn).toHaveBeenCalled();
    handle.stop();
  });
});
