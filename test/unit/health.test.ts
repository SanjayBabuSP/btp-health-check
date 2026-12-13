import type { Application } from 'express';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../../src/config';
import { installHealthEndpoint } from '../../src/health/endpoint';
import { scanProject } from '../../src/health/project';
import { sampleMemory } from '../../src/memory/analyze';
import { createMockCds } from '../helpers/mock-cds';

function project(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'btp-health-'));

  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }

  return root;
}

describe('project health scan', () => {
  it('passes a clean project', async () => {
    const root = project({
      'srv/a.cds': '{i18n>Hello}',
      '_i18n/i18n.properties': 'Hello=Hi\n',
    });

    try {
      const report = await scanProject(root, {
        memorySample: sampleMemory({
          limitBytes: 1024 ** 3,
          memoryUsage: () => ({
            rss: 100 * 1024 ** 2,
            heapUsed: 10 * 1024 ** 2,
            heapTotal: 20 * 1024 ** 2,
            external: 0,
            arrayBuffers: 0,
          }),
        }),
      });

      expect(report.tool).toBe('btp-health-check');
      expect(report.status).toBe('pass');
      expect(report.checks.slice(0, 2).map((check) => check.name)).toEqual(['i18n', 'memory']);
      expect(report.checks.map((check) => check.name)).toEqual(
        expect.arrayContaining([
          'xs-security-roles',
          'xs-app-destinations',
          'xs-app-auth',
          'mta-cds-requires',
          'node-engine',
        ])
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('fails when required i18n keys are missing', async () => {
    const root = project({
      'srv/a.cds': '{i18n>Missing}',
      '_i18n/i18n.properties': 'Other=Other\n',
    });

    try {
      const report = await scanProject(root);

      expect(report.status).toBe('fail');
      expect(report.i18n.summary.missing).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('summarizes the CDS model when available', async () => {
    const root = project();
    const { cds } = createMockCds();

    try {
      Object.assign(cds, {
        model: {
          definitions: {
            'my.Service': { kind: 'service' },
            'my.Entity': { kind: 'entity', keys: { ID: {} } },
            'my.NoKey': { kind: 'entity' },
          },
        },
      });
      const report = await scanProject(root, { cds });

      expect(report.model).toEqual({
        services: 1,
        entities: 2,
        keysMissing: ['my.NoKey'],
      });
      expect(report.checks.find((check) => check.name === 'model')?.status).toBe('warn');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('summarizes bindings without exposing credentials', async () => {
    const root = project({
      'default-env.json': JSON.stringify({
        VCAP_SERVICES: {
          destination: [{ name: 'dest', credentials: { url: 'https://x', clientsecret: 's' } }],
        },
      }),
    });

    try {
      const report = await scanProject(root);

      expect(report.bindings).toEqual({
        sources: [expect.stringContaining('default-env.json')],
        services: ['destination:dest'],
      });
      expect(JSON.stringify(report)).not.toContain('clientsecret');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('health endpoint installation', () => {
  it('installs the endpoint in development', () => {
    const { cds } = createMockCds();
    const app = { get: jest.fn() } as unknown as Application;

    expect(installHealthEndpoint(cds, app, DEFAULTS)).toBe(true);
    expect(app.get).toHaveBeenCalledWith(DEFAULTS.healthEndpoint, expect.any(Function));
  });

  it('does not install in production unless explicitly allowed', () => {
    const production = createMockCds({ production: true });
    const app = { get: jest.fn() } as unknown as Application;

    expect(installHealthEndpoint(production.cds, app, DEFAULTS)).toBe(false);
    expect(app.get).not.toHaveBeenCalled();
    expect(
      installHealthEndpoint(production.cds, app, {
        ...DEFAULTS,
        exposeHealthInProduction: true,
      })
    ).toBe(true);
  });

  it('honours a disabled endpoint', () => {
    const { cds } = createMockCds();
    const app = { get: jest.fn() } as unknown as Application;

    expect(installHealthEndpoint(cds, app, { ...DEFAULTS, healthEndpoint: false })).toBe(false);
  });
});
