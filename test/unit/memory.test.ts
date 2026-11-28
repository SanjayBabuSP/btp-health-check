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
  recommendMemory,
} from '../../src/memory/cgroup';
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
      eventsText: '2026-01-01T00:00:00Z app crashed: exit status 137',
      execArgv: ['--max-old-space-size=512'],
    });
    const crash = explainCfCrash({ eventsText: 'app crashed' });
    const clean = explainCfCrash({ eventsText: 'app started' });

    expect(oom.status).toBe('fail');
    expect(oom.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining(['container-memory-quota', 'v8-limit-exceeds-container'])
    );
    expect(crash.findings[0]?.code).toBe('crash-without-oom-marker');
    expect(clean.findings[0]?.code).toBe('no-memory-evidence');
  });

  it('renders a memory report and recommendation', () => {
    const current = sample();
    const analysis = analyzeMemorySample(current);
    const text = renderMemoryAnalysis(current, analysis);

    expect(text).toContain('Memory guard report');
    expect(text).toContain('RSS:');
    expect(formatRecommendation(analysis.recommendation)).toContain('--max-old-space-size');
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
