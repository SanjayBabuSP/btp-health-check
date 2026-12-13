import { checkI18n, type I18nReport } from '../i18n/check';
import { analyzeMemorySample, sampleMemory } from '../memory/analyze';
import type { MemoryAnalysis, MemorySample } from '../memory/types';
import { loadBindings } from '../destination/sources';
import { runLocalChecks, type LocalCheck } from '../local/xs';
import type { CdsRuntime } from '../types';
import { isRecord } from '../utils';

export interface HealthCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  findings: number;
  details?: Record<string, unknown>;
}

export interface ProjectHealthReport {
  tool: 'btp-health-check';
  generatedAt: string;
  root: string;
  status: 'pass' | 'warn' | 'fail';
  checks: HealthCheck[];
  i18n: I18nReport;
  memory: { sample: MemorySample; analysis: MemoryAnalysis };
  model?: ModelSummary;
  bindings?: { sources: string[]; services: string[] };
  local?: LocalCheck[];
}

export interface ModelSummary {
  services: number;
  entities: number;
  keysMissing: string[];
}

/** Options for the local project health scan. */
export interface ProjectScanOptions {
  cds?: CdsRuntime;
  memorySample?: MemorySample;
}

/** Runs the local, credential-free checks used by the CAP health endpoint. */
export async function scanProject(
  root: string,
  options: ProjectScanOptions = {}
): Promise<ProjectHealthReport> {
  const i18n = checkI18n({ root });
  const sample = options.memorySample ?? sampleMemory();
  const memory = { sample, analysis: analyzeMemorySample(sample) };
  const model = summarizeModel(options.cds);
  const bindings = await summarizeBindings(root);
  const local = runLocalChecks(root);
  const checks: HealthCheck[] = [
    {
      name: 'i18n',
      status:
        i18n.summary.missing > 0 || i18n.summary.duplicate > 0
          ? 'fail'
          : i18n.findings.length > 0
            ? 'warn'
            : 'pass',
      findings: i18n.findings.length,
      details: i18n.summary,
    },
    {
      name: 'memory',
      status: memory.analysis.status,
      findings: memory.analysis.findings.filter((finding) => finding.severity !== 'info').length,
      details: {
        usageRatio: sample.usageRatio,
        limitBytes: sample.limitBytes,
      },
    },
  ];

  if (model) {
    checks.push({
      name: 'model',
      status: model.keysMissing.length > 0 ? 'warn' : 'pass',
      findings: model.keysMissing.length,
      details: { ...model },
    });
  }

  if (bindings) {
    checks.push({
      name: 'bindings',
      status: 'pass',
      findings: 0,
      details: bindings,
    });
  }

  for (const check of local) {
    checks.push({
      name: check.name,
      status: check.status,
      findings: check.findings.length,
      details: { findings: check.findings },
    });
  }

  return {
    tool: 'btp-health-check',
    generatedAt: new Date().toISOString(),
    root,
    status: overallStatus(checks),
    checks,
    i18n,
    memory,
    model,
    bindings,
    local,
  };
}

async function summarizeBindings(
  root: string
): Promise<{ sources: string[]; services: string[] } | undefined> {
  try {
    const bindings = await loadBindings({ cwd: root, includeDefaultFiles: true });

    if (bindings.sources.length === 0) {
      return undefined;
    }

    return {
      sources: bindings.sources,
      services: Object.entries(bindings.services).map(
        ([name, entries]) => `${name}:${entries.map((entry) => entry.name).join(',')}`
      ),
    };
  } catch {
    return undefined;
  }
}

function summarizeModel(cds: CdsRuntime | undefined): ModelSummary | undefined {
  const model = cds?.model as unknown;

  if (!isRecord(model) || !isRecord(model.definitions)) {
    return undefined;
  }

  let services = 0;
  let entities = 0;
  const keysMissing: string[] = [];

  for (const [name, definition] of Object.entries(model.definitions)) {
    if (!isRecord(definition)) {
      continue;
    }

    if (definition.kind === 'service') {
      services += 1;
    }

    if (definition.kind === 'entity') {
      entities += 1;

      if (!isRecord(definition.keys) || Object.keys(definition.keys).length === 0) {
        keysMissing.push(name);
      }
    }
  }

  return { services, entities, keysMissing };
}

function overallStatus(checks: HealthCheck[]): 'pass' | 'warn' | 'fail' {
  if (checks.some((check) => check.status === 'fail')) {
    return 'fail';
  }

  return checks.some((check) => check.status === 'warn') ? 'warn' : 'pass';
}
