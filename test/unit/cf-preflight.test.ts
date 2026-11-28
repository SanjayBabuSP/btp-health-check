import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCfClient } from '../../src/cf/client';
import {
  decodeTokenExpiry,
  parseCfVersion,
  readCfConfig,
  runPreflight,
} from '../../src/cf/preflight';
import { createCfRunner } from '../helpers/cf-api';

function token(exp: number): string {
  const payload = Buffer.from(JSON.stringify({ exp })).toString('base64url');
  return `bearer header.${payload}.signature`;
}

describe('CF preflight', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'btp-cf-home-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('rejects CF CLI versions before v8', async () => {
    const runner = createCfRunner(new Map([['version', 'cf version 7.7.0+old']]));
    const client = createCfClient({ runner });

    await expect(runPreflight({ client, runner, homeDir: dir })).rejects.toThrow(/v8/);
  });

  it('reads the target and warns when the token is close to expiry', async () => {
    const exp = Math.floor(new Date('2026-11-28T10:01:00Z').getTime() / 1000);
    writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({
        Target: 'https://api.example.test',
        OrganizationFields: { Name: 'org' },
        SpaceFields: { Name: 'space' },
        AccessToken: token(exp),
      })
    );
    const runner = createCfRunner(
      new Map<string, unknown>([
        ['version', 'cf version 8.7.0+fixture'],
        ['curl /v3/info', { version: '3.180.0' }],
        [
          'curl /v3/organizations?names=org&per_page=2',
          { resources: [{ guid: 'org-guid', name: 'org' }] },
        ],
        [
          'curl /v3/spaces?names=space&per_page=2&organization_guids=org-guid',
          { resources: [{ guid: 'space-guid', name: 'space' }] },
        ],
      ])
    );
    const client = createCfClient({ runner });
    const preflight = await runPreflight({
      client,
      runner,
      homeDir: dir,
      now: new Date('2026-11-28T10:00:00Z'),
      requireTarget: true,
    });

    expect(preflight.target).toMatchObject({
      apiUrl: 'https://api.example.test',
      org: 'org',
      space: 'space',
      organizationGuid: 'org-guid',
      spaceGuid: 'space-guid',
    });
    expect(preflight.target.warnings.join(' ')).toMatch(/expires in 60 seconds/);
    expect(preflight.apiVersion).toBe('3.180.0');
  });

  it('warns when no target is configured', async () => {
    const runner = createCfRunner(
      new Map<string, unknown>([
        ['version', 'cf version 8.7.0'],
        ['curl /v3/info', { version: '3.180.0' }],
      ])
    );
    const client = createCfClient({ runner });
    const preflight = await runPreflight({ client, runner, homeDir: dir, requireTarget: true });

    expect(preflight.target.warnings.join(' ')).toMatch(/No organization\/space is targeted/);
  });

  it('parses versions, config and token expiry without exposing the token', () => {
    expect(parseCfVersion('cf version 8.7.0+abc')).toBe(8);
    expect(parseCfVersion('version 7.2.0')).toBe(7);
    expect(parseCfVersion('nothing')).toBeUndefined();
    expect(decodeTokenExpiry(token(1700000000))?.toISOString()).toBe(
      new Date(1700000000 * 1000).toISOString()
    );
    expect(decodeTokenExpiry('not-a-token')).toBeUndefined();

    writeFileSync(
      path.join(dir, 'config.json'),
      JSON.stringify({
        Target: 'https://api.example.test',
        OrganizationFields: { Name: 'org' },
        SpaceFields: { Name: 'space' },
        AccessToken: token(1700000000),
      })
    );

    const config = readCfConfig({ homeDir: dir, env: {} });
    expect(config).toMatchObject({
      target: 'https://api.example.test',
      org: 'org',
      space: 'space',
    });
    expect(config.accessToken).toContain('header.');
  });
});
