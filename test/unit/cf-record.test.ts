import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assessApp } from '../../src/cf/assess';
import { normalizeAllowedPath } from '../../src/cf/allowlist';
import { collectAppEvidence } from '../../src/cf/evidence';
import { loadFixtureIndex } from '../../src/cf/fixtures';
import { openFixtureBundle, recordAppBundle } from '../../src/cf/record';
import { appApiResponses, createCfRunner } from '../helpers/cf-api';

describe('cf record and offline replay', () => {
  let dir: string;
  let home: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'btp-cf-bundle-'));
    home = mkdtempSync(path.join(os.tmpdir(), 'btp-cf-home-'));
    writeFileSync(
      path.join(home, 'config.json'),
      JSON.stringify({
        Target: 'https://api.example.test',
        OrganizationFields: { Name: 'org' },
        SpaceFields: { Name: 'space' },
        AccessToken: 'bearer header.eyJleHAiOjQxMDI0NDQ4MDB9.signature',
      })
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  });

  it('records a bundle that replays fully offline', async () => {
    const recorded = await recordAppBundle({
      app: 'demo',
      dir,
      homeDir: home,
      runner: createCfRunner(appApiResponses()),
    });

    expect(recorded.index.requests.length).toBeGreaterThan(5);
    expect(recorded.index.target?.spaceGuid).toBe('space-guid');

    const bundle = openFixtureBundle(dir);
    const evidence = await collectAppEvidence(bundle.client, bundle.target, 'demo');
    const report = await assessApp(evidence);

    expect(report.app).toBe('demo');
    expect(report.checks.every((check) => check.id.startsWith('app.'))).toBe(true);
  });

  it('records the Phase 2 request families with redaction', async () => {
    const recorded = await recordAppBundle({
      app: 'demo',
      dir,
      homeDir: home,
      runner: createCfRunner(appApiResponses()),
      include: [
        'tasks',
        'builds',
        'packages',
        'droplets',
        'revisions',
        'sidecars',
        'events',
        'logs',
      ],
    });
    const files = recorded.index.requests.map((request) => request.file).join(' ');

    expect(files).toContain('tasks');
    expect(files).toContain('builds');
    expect(files).toContain('packages');
    expect(files).toContain('droplets');
    expect(files).toContain('revisions');
    expect(files).toContain('sidecars');
    expect(files).toContain('audit_events');
    expect(files).toContain('logs-demo');

    for (const file of walk(dir)) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toContain('opaqueTOKENvalue123');
      expect(content).not.toContain('"secret"');
      expect(content).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/);
    }
  });

  it('contains no secret values and only allow-listed paths', async () => {
    const recorded = await recordAppBundle({
      app: 'demo',
      dir,
      homeDir: home,
      runner: createCfRunner(appApiResponses()),
    });
    const index = loadFixtureIndex(dir);

    for (const request of index.requests) {
      if (request.path) {
        expect(() => normalizeAllowedPath(request.path!)).not.toThrow();
      }
    }

    expect(recorded.index.requests.length).toBe(index.requests.length);

    for (const file of walk(dir)) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/);
      expect(content).not.toContain('-----BEGIN');
      expect(content).not.toMatch(/clientsecret\s*[:=]\s*[^"‹]/i);
      expect(content).not.toMatch(/https?:\/\/[^/\s:@]+:[^/\s@]+@/);
      expect(content).not.toContain('"secret"');
    }
  });
});

function walk(dir: string): string[] {
  const result: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      result.push(...walk(full));
    } else {
      result.push(full);
    }
  }

  return result;
}
