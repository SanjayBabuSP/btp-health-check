import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CfApiError, createCfClient, friendlyCfError, readCfError } from '../../src/cf/client';
import {
  createFixtureRunner,
  createRecordingRunner,
  loadFixtureIndex,
} from '../../src/cf/fixtures';
import {
  assertAllowedCliArgs,
  assertValidResourceName,
  isAllowedPath,
  normalizeAllowedPath,
} from '../../src/cf/allowlist';
import { createCfRunner } from '../helpers/cf-api';

describe('CF v3 client', () => {
  it('F2: follows pagination across three pages', async () => {
    const runner = createCfRunner(
      new Map<string, unknown>([
        [
          'curl /v3/apps?per_page=2',
          {
            pagination: {
              next: { href: 'https://api.example.test/v3/apps?page=2&per_page=2' },
            },
            resources: [{ guid: 'a' }, { guid: 'b' }],
          },
        ],
        [
          'curl /v3/apps?page=2&per_page=2',
          {
            pagination: {
              next: { href: '/v3/apps?page=3&per_page=2' },
            },
            resources: [{ guid: 'c' }],
          },
        ],
        [
          'curl /v3/apps?page=3&per_page=2',
          { pagination: { next: null }, resources: [{ guid: 'd' }] },
        ],
      ])
    );
    const client = createCfClient({ runner });
    const result = await client.list<{ guid: string }>('/v3/apps?per_page=2');

    expect(result.map((entry) => entry.guid)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('stops at the safety cap and warns', async () => {
    const warnings: string[] = [];
    const runner = createCfRunner(
      new Map<string, unknown>([
        [
          'curl /v3/apps?per_page=1',
          {
            pagination: { next: { href: '/v3/apps?page=2&per_page=1' } },
            resources: [{ guid: 'a' }],
          },
        ],
      ])
    );
    const client = createCfClient({ runner, maxResources: 1, onWarning: (m) => warnings.push(m) });
    const result = await client.list('/v3/apps?per_page=1');

    expect(result).toHaveLength(1);
    expect(warnings[0]).toMatch(/safety cap/);
  });

  it('F2: detects CF error bodies and maps them to a friendly hint', async () => {
    const client = createCfClient({
      runner: createCfRunner(
        new Map<string, unknown>([
          [
            'curl /v3/apps?names=missing',
            {
              errors: [{ code: 10003, title: 'CF-NotAuthenticated', detail: 'Invalid token' }],
            },
          ],
        ])
      ),
    });

    await expect(client.list('/v3/apps?names=missing')).rejects.toBeInstanceOf(CfApiError);

    try {
      await client.list('/v3/apps?names=missing');
    } catch (error) {
      expect(error).toBeInstanceOf(CfApiError);
      expect(friendlyCfError(error as CfApiError)).toContain('cf login');
    }
  });

  it('rejects non-allow-listed paths before calling cf', async () => {
    let called = false;
    const client = createCfClient({
      runner: () => {
        called = true;
        return '{}';
      },
    });

    await expect(client.get('/v3/apps/app-guid/service_bindings')).rejects.toThrow(/allow-list/);
    expect(called).toBe(false);
  });

  it('rejects absolute URLs and traversal', () => {
    expect(() => normalizeAllowedPath('https://evil.example/v3/info')).toThrow(/non-v3/);
    expect(() => normalizeAllowedPath('/v3/apps/../../v3/info')).toThrow(/traversal/);
    expect(() => normalizeAllowedPath('/v2/apps')).toThrow(/non-v3/);
  });

  it('keeps the allow-list GET-only and matches verified paths', () => {
    expect(isAllowedPath('/v3/info')).toBe(true);
    expect(isAllowedPath('/v3/service_credential_bindings?app_guids=x')).toBe(true);
    expect(isAllowedPath('/v3/service_credential_bindings/abc/details')).toBe(true);
    expect(isAllowedPath('/v3/apps/abc/ssh_enabled')).toBe(true);
    expect(isAllowedPath('/v3/apps/abc/droplets/current')).toBe(true);
    expect(isAllowedPath('/v3/processes/abc/stats')).toBe(true);
    expect(isAllowedPath('/v3/routes/abc/destinations')).toBe(true);
    expect(isAllowedPath('/v3/organizations/abc/usage_summary')).toBe(true);
    expect(isAllowedPath('/v3/environment_variable_groups/running')).toBe(true);
    expect(isAllowedPath('/v3/apps/abc/service_bindings')).toBe(false);
  });

  it('allows the Phase 2 GET resources and rejects traversal', () => {
    for (const path of [
      '/v3/roles?per_page=10',
      '/v3/tasks?app_guids=abc',
      '/v3/apps/abc/tasks',
      '/v3/builds?app_guids=abc',
      '/v3/apps/abc/packages',
      '/v3/apps/abc/droplets',
      '/v3/apps/abc/revisions',
      '/v3/apps/abc/revisions/deployed',
      '/v3/apps/abc/sidecars',
      '/v3/apps/abc/manifest',
      '/v3/stacks',
      '/v3/buildpacks',
      '/v3/spaces/abc/running_security_groups',
      '/v3/spaces/abc/staging_security_groups',
      '/v3/service_offerings',
      '/v3/service_offerings/abc',
      '/v3/service_plans',
    ]) {
      expect(isAllowedPath(path)).toBe(true);
    }

    expect(() => normalizeAllowedPath('/v3/apps/abc/tasks/../restart')).toThrow(/traversal/);
    expect(() => normalizeAllowedPath('/v3/roles/../apps')).toThrow(/traversal/);
    expect(() => normalizeAllowedPath('/v3/apps/abc/manifest/../../restart')).toThrow(/traversal/);
    expect(isAllowedPath('/v3/apps/abc/builds')).toBe(false);
  });

  it('reads the error shape defensively', () => {
    expect(
      readCfError({ code: 10001, title: 'UnknownError', detail: 'x' }, '/v3/info')
    ).toMatchObject({
      code: 10001,
      title: 'UnknownError',
    });
    expect(readCfError({ resources: [] }, '/v3/info')).toBeUndefined();
  });
});

describe('CF CLI allow-list', () => {
  it('allows version, allow-listed curls and logs --recent', () => {
    expect(() => assertAllowedCliArgs(['version'])).not.toThrow();
    expect(() => assertAllowedCliArgs(['curl', '/v3/info'])).not.toThrow();
    expect(() => assertAllowedCliArgs(['curl', '/v3/apps?space_guids=x'])).not.toThrow();
    expect(() => assertAllowedCliArgs(['logs', 'demo', '--recent'])).not.toThrow();
  });

  it('rejects state-changing commands and extra curl flags', () => {
    for (const args of [
      ['restart', 'demo'],
      ['ssh', 'demo'],
      ['curl', '-X', 'POST', '/v3/apps'],
      ['curl', '/v3/apps', '--output', 'x'],
      ['version', '--help'],
      ['logs', 'demo'],
      ['logs', 'demo', '--recent', 'extra'],
    ]) {
      expect(() => assertAllowedCliArgs(args)).toThrow(/Refusing/);
    }
  });

  it('rejects traversal and unsafe app or space names', () => {
    expect(() => assertAllowedCliArgs(['curl', '/v3/apps/x/tasks/../restart'])).toThrow(
      /traversal/
    );
    expect(() => assertAllowedCliArgs(['logs', '--help', '--recent'])).toThrow(/starts with/);
    expect(() => assertAllowedCliArgs(['logs', 'my app', '--recent'])).toThrow(/whitespace/);
    expect(() => assertAllowedCliArgs(['logs', 'my\napp', '--recent'])).toThrow(/whitespace/);
    expect(() => assertValidResourceName('demo', 'app name')).not.toThrow();
    expect(() => assertValidResourceName('', 'app name')).toThrow(/empty/);
    expect(() => assertValidResourceName('-demo', 'app name')).toThrow(/starts with/);
    expect(() => assertValidResourceName('demo\tx', 'space name')).toThrow(/whitespace/);
  });
});

describe('fixture runner and recorder', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'btp-cf-fixture-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('replays a recorded bundle without calling cf', () => {
    mkdirSync(path.join(dir, 'requests'), { recursive: true });
    writeFileSync(
      path.join(dir, 'index.json'),
      JSON.stringify({
        tool: 'btp-health-check',
        recordedAt: '2026-01-01T00:00:00Z',
        requests: [
          {
            args: ['curl', '/v3/info'],
            path: '/v3/info',
            file: 'requests/info.json',
          },
        ],
      })
    );
    writeFileSync(path.join(dir, 'requests', 'info.json'), JSON.stringify({ version: '3.180.0' }));

    const runner = createFixtureRunner(dir);
    const client = createCfClient({ runner });

    return expect(client.get('/v3/info')).resolves.toMatchObject({ version: '3.180.0' });
  });

  it('records redacted JSON and never stores JWTs or URL credentials', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIiwiaWF0IjoxNzAwMDAwMDAwfQ.signature123456';
    const recording = createRecordingRunner({
      dir,
      runner: (args) =>
        JSON.stringify({
          args,
          AccessToken: jwt,
          url: 'https://user:password@example.test/path',
          nested: { clientsecret: 'supersecret', name: 'visible' },
        }),
    });

    recording.runner(['curl', '/v3/info']);
    const index = recording.finish();
    const content = readFileSync(path.join(dir, index.requests[0]!.file), 'utf8');

    expect(content).not.toContain(jwt);
    expect(content).not.toContain('supersecret');
    expect(content).not.toContain('user:password');
    expect(content).toContain('‹redacted');
    expect(loadFixtureIndex(dir).requests).toHaveLength(1);
  });

  it('refuses to record non-read-only commands', () => {
    const recording = createRecordingRunner({ dir, runner: () => '' });

    expect(() => recording.runner(['ssh', 'app', '-c', 'rm -rf /'])).toThrow(/Refusing/);
    expect(() => recording.runner(['curl', '/v3/apps/app/../../info'])).toThrow(/traversal/);
  });
});
