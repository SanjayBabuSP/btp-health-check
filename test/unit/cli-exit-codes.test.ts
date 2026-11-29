import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const cli = path.join(root, 'dist', 'cli.js');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd = root): CliResult {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });

  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function metadata(includeTitle: boolean): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="Demo" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="Book">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.Int32" Nullable="false"/>
        ${includeTitle ? '<Property Name="Title" Type="Edm.String"/>' : ''}
      </EntityType>
      <EntitySet Name="Books" EntityType="Demo.Book"/>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>
`;
}

describe('CLI exit codes', () => {
  let dir: string;
  let baseline: string;
  let current: string;

  beforeAll(() => {
    if (!existsSync(cli)) {
      execFileSync(npm, ['run', 'build'], { cwd: root, stdio: 'ignore' });
    }

    dir = mkdtempSync(path.join(os.tmpdir(), 'btp-cli-exit-'));
    baseline = path.join(dir, 'baseline.xml');
    current = path.join(dir, 'current.xml');
    writeFileSync(baseline, metadata(true));
    writeFileSync(current, metadata(false));
  }, 120000);

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('exits 0 when no findings reach the threshold', () => {
    const result = runCli(['odata', baseline, baseline]);

    expect(result.status).toBe(0);
  });

  it('exits 1 when findings reach the threshold', () => {
    const result = runCli(['odata', baseline, current]);

    expect(result.status).toBe(1);
  });

  it('exits 2 for a missing input file', () => {
    const result = runCli(['odata', path.join(dir, 'missing.xml'), current]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('btp-health-check:');
  });

  it('exits 2 for an unknown flag', () => {
    const result = runCli(['--definitely-not-a-flag']);

    expect(result.status).toBe(2);
  });

  it('exits 2 for a missing required argument', () => {
    const result = runCli(['odata']);

    expect(result.status).toBe(2);
  });

  it('exits 0 for help', () => {
    const result = runCli(['--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
  });

  it('emits the v1 envelope for JSON output', () => {
    const result = runCli(['odata', baseline, current, '--format', 'json']);
    const report = JSON.parse(result.stdout) as {
      schemaVersion: number;
      tool: string;
      findings: Array<{ id: string }>;
    };

    expect(result.status).toBe(1);
    expect(report.schemaVersion).toBe(1);
    expect(report.tool).toBe('btp-health-check');
    expect(report.findings.some((finding) => finding.id === 'odata.property-removed')).toBe(true);
  });

  it('emits the envelope from --format sarif and llm', () => {
    const sarif = runCli(['odata', baseline, current, '--format', 'sarif']);
    const llm = runCli(['odata', baseline, current, '--format', 'llm']);

    expect((JSON.parse(sarif.stdout) as { version: string }).version).toBe('2.1.0');
    expect(llm.stdout).toContain('# btp-health-check odata');
    expect(llm.stdout).toContain('odata.property-removed');
  });

  it('warns when the deprecated --json alias is used', () => {
    const result = runCli(['users', '--project', root, '--json']);

    expect(result.stderr).toContain('--json is deprecated');
    expect((JSON.parse(result.stdout) as { schemaVersion: number }).schemaVersion).toBe(1);
  });
});
