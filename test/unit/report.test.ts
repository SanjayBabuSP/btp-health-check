import Ajv2020 from 'ajv/dist/2020';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditCapProject } from '../../src/audit/scan';
import { assessApp } from '../../src/cf/assess';
import { createCfClient } from '../../src/cf/client';
import { collectAppEvidence } from '../../src/cf/evidence';
import { compareSnapshots } from '../../src/drift/compare';
import { normalizeSnapshot } from '../../src/drift/cf';
import { diagnoseDestination } from '../../src/destination/diagnose';
import type { BindingCollection } from '../../src/destination/types';
import { checkI18n } from '../../src/i18n/check';
import { scanProject } from '../../src/health/project';
import { explainCfCrash, sampleMemory, analyzeMemorySample } from '../../src/memory/analyze';
import { diffMetadataXml } from '../../src/odata/diff';
import {
  fromAuditReport,
  fromCfAssessment,
  fromDestinationReport,
  fromDiffReport,
  fromDriftReport,
  fromI18nReport,
  fromMemoryAnalysis,
  fromProjectHealth,
} from '../../src/report/adapters';
import {
  LLM_MAX_CHARS,
  renderLlm,
  renderReport,
  renderReportMarkdown,
  renderReportText,
  renderSarif,
} from '../../src/report/render';
import type { Report, ReportFinding } from '../../src/report/types';
import schema from '../../schema/report.v1.json';
import { appApiResponses, createCfRunner, TARGET } from '../helpers/cf-api';

const validator = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const BINDINGS: BindingCollection = {
  sources: ['test'],
  services: {
    destination: [
      {
        name: 'dest',
        label: 'destination',
        credentials: { url: 'https://destination.example.test' },
      },
    ],
  },
};
const DESTINATION = JSON.stringify({
  destinationConfiguration: {
    Name: 'S4_BP',
    URL: 'https://s4.example.test/sap/opu/odata/sap/API',
    Authentication: 'NoAuthentication',
    ProxyType: 'Internet',
  },
});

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

function assertValid(report: Report): void {
  const valid = validator(report);

  if (!valid) {
    throw new Error(JSON.stringify(validator.errors, null, 2));
  }

  expect(valid).toBe(true);
}

describe('report envelope', () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'btp-report-'));
    mkdirSync(path.join(dir, '_i18n'), { recursive: true });
    writeFileSync(path.join(dir, 'service.cds'), '// {i18n>missing}\n');
    writeFileSync(path.join(dir, '_i18n', 'i18n.properties'), 'present=Hello\n');
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('validates every adapter output against schema/report.v1.json', async () => {
    const client = createCfClient({ runner: createCfRunner(appApiResponses()) });
    const evidence = await collectAppEvidence(client, TARGET, 'demo');
    const cf = await assessApp(evidence);
    const destination = await diagnoseDestination('S4_BP', {
      bindings: BINDINGS,
      offline: true,
      destinationJson: DESTINATION,
    });
    const i18n = checkI18n({ root: dir });
    const diff = diffMetadataXml(metadata(true), metadata(false), {
      baselineLabel: 'old',
      currentLabel: 'new',
    });
    const left = normalizeSnapshot({
      app: 'demo',
      env: { LOG_LEVEL: 'debug' },
      bindings: [],
      routes: [],
      processes: [],
    });
    const right = normalizeSnapshot({
      app: 'demo',
      env: { LOG_LEVEL: 'info' },
      bindings: [],
      routes: [],
      processes: [],
    });
    const drift = compareSnapshots(left, right);
    const memory = explainCfCrash({
      events: [
        { type: 'audit.app.process.crash', exitStatus: 137, createdAt: '2026-11-29T00:00:00Z' },
      ],
    });
    const sample = sampleMemory({
      limitBytes: 100 * 1024 ** 2,
      memoryUsage: () => ({
        rss: 95 * 1024 ** 2,
        heapUsed: 10 * 1024 ** 2,
        heapTotal: 20 * 1024 ** 2,
        external: 0,
        arrayBuffers: 0,
      }),
    });
    const liveMemory = analyzeMemorySample(sample);
    const project = await scanProject(dir);
    const audit = auditCapProject(path.join(__dirname, '..', 'app'));
    const reports: Report[] = [
      fromAuditReport(audit),
      fromCfAssessment(cf),
      fromDestinationReport(destination),
      fromI18nReport(i18n),
      fromDiffReport(diff),
      fromDriftReport(drift),
      fromMemoryAnalysis(memory),
      fromMemoryAnalysis(liveMemory),
      fromProjectHealth(project),
    ];

    for (const report of reports) {
      assertValid(report);
    }

    const auditEnvelope = fromAuditReport(audit);

    expect(auditEnvelope.data?.score).toBe(audit.score);
    expect(auditEnvelope.findings).toHaveLength(audit.findings.length);
  });

  it('fills evidence and next steps for CF checks', async () => {
    const client = createCfClient({ runner: createCfRunner(appApiResponses()) });
    const evidence = await collectAppEvidence(client, TARGET, 'demo');
    const envelope = fromCfAssessment(await assessApp(evidence));
    const crashes = envelope.findings.find((finding) => finding.id === 'app.crashes');
    const heap = envelope.findings.find((finding) => finding.id === 'app.heap-vs-quota');

    expect(crashes?.next).toContain('btp-health-check memory explain demo');
    expect(crashes?.evidence).toHaveProperty('count24h');
    expect(heap?.evidence).toMatchObject({ maxOldSpaceMb: 384, quotaMb: 512 });
  });

  it('renders SARIF with i18n file and line locations', () => {
    const envelope = fromI18nReport(checkI18n({ root: dir }));
    const sarif = JSON.parse(renderSarif(envelope)) as {
      runs: Array<{ results: Array<Record<string, unknown>> }>;
    };
    const missing = sarif.runs[0]?.results.find((result) => result.ruleId === 'i18n.missing') as {
      locations?: Array<{ physicalLocation: Record<string, unknown> }>;
    };

    expect(missing.locations?.[0]?.physicalLocation).toMatchObject({
      artifactLocation: { uri: 'service.cds' },
      region: { startLine: 1 },
    });
  });

  it('renders only failing and warning findings for AI chats', () => {
    const findings: ReportFinding[] = [
      { id: 'app.state', title: 'App state', status: 'pass' },
      { id: 'app.crashes', title: 'Crash evidence', status: 'fail', cause: 'OOM', fix: 'Resize' },
      { id: 'app.ssh', title: 'SSH access', status: 'warn', cause: 'Enabled' },
    ];
    const report = build(findings);
    const text = renderLlm(report);

    expect(text).toContain('app.crashes');
    expect(text).toContain('app.ssh');
    expect(text).not.toContain('app.state');
    expect(text).not.toContain('passed');
  });

  it('caps the AI-chat renderer and marks truncation', () => {
    const findings: ReportFinding[] = Array.from({ length: 80 }, (_, index) => ({
      id: `app.failure-${index}`,
      title: `Failure ${index} ${'x'.repeat(120)}`,
      status: 'fail',
      cause: 'y'.repeat(120),
      fix: 'z'.repeat(120),
    }));
    const text = renderLlm(build(findings));

    expect(text.length).toBeLessThanOrEqual(LLM_MAX_CHARS);
    expect(text).toContain('Truncated');
  });

  it('renders generic text, Markdown and format dispatch', () => {
    const report = {
      ...build([
        {
          id: 'app.crashes',
          title: 'Crash evidence',
          status: 'fail',
          cause: 'OOM',
          fix: 'Resize',
          docs: 'https://example.test/docs',
          evidence: { exitStatus: 137 },
          next: ['btp-health-check memory explain app'],
          requires: 'SpaceDeveloper',
          confidence: 'high',
          location: { file: 'srv/x.cds', line: 3 },
        },
        { id: 'app.ssh', title: 'SSH', status: 'info' },
        { id: 'app.state', title: 'State', status: 'skip' },
      ]),
      target: { apiUrl: 'https://api.example.test', org: 'org', space: 'prod' },
      subject: 'demo',
    };

    expect(renderReportText(report)).toContain('Target: API https://api.example.test');
    expect(renderReportText(report)).toContain('Fix: Resize');
    expect(renderReportMarkdown(report)).toContain('| fail | `app.crashes` |');
    expect(renderReport(report, 'text')).toContain('btp-health-check app');
    expect(renderReport(report, 'markdown')).toContain('# btp-health-check app');
    expect(renderReport(report, 'json')).toContain('"schemaVersion": 1');
    expect(renderReport(report, 'sarif')).toContain('"version": "2.1.0"');
    const empty = build([]);

    expect(renderReportMarkdown(empty)).toContain('No findings');
    expect(renderReportText(empty)).toContain('Summary:');
  });

  it('rejects a report that violates the schema', () => {
    const report = build([]) as unknown as Record<string, unknown>;
    report.schemaVersion = 2;

    expect(validator(report)).toBe(false);
  });
});

function build(findings: ReportFinding[]): Report {
  return {
    schemaVersion: 1,
    tool: 'btp-health-check',
    command: 'app',
    version: '0.0.0',
    generatedAt: '2026-11-29T00:00:00.000Z',
    status: findings.some((finding) => finding.status === 'fail')
      ? 'fail'
      : findings.some((finding) => finding.status === 'warn')
        ? 'warn'
        : 'pass',
    summary: {
      pass: findings.filter((finding) => finding.status === 'pass').length,
      warn: findings.filter((finding) => finding.status === 'warn').length,
      fail: findings.filter((finding) => finding.status === 'fail').length,
      info: findings.filter((finding) => finding.status === 'info').length,
      skip: findings.filter((finding) => finding.status === 'skip').length,
      total: findings.length,
    },
    findings,
    warnings: [],
  };
}
