#!/usr/bin/env node

import { Command } from 'commander';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { listMockedUsers, type DevUser } from './dev-users/users';
import { diagnoseDestination } from './destination/diagnose';
import { renderDestinationReport } from './destination/render';
import { loadBindings } from './destination/sources';
import { cfCliRunner, collectCfSnapshot, normalizeSnapshot } from './drift/cf';
import { compareSnapshots, hasUnexpectedDrift } from './drift/compare';
import { renderDriftReport } from './drift/render';
import type { CfDestination, DriftRules } from './drift/types';
import type { DriftFormat } from './drift/render';
import { checkI18n, failsOn, parseIssueList } from './i18n/check';
import { renderI18nReport } from './i18n/render';
import {
  analyzeMemorySample,
  explainCfCrash,
  renderMemoryAnalysis,
  sampleMemory,
} from './memory/analyze';
import { startMemoryGuard } from './memory/sampler';
import { diffModels } from './odata/diff';
import { loadMetadata, parseMetadataXml } from './odata/metadata';
import { renderDiffReport } from './odata/render';
import { scanProject } from './health/project';
import type { CdsRuntime } from './types';
import { errorMessage, isRecord } from './utils';

interface OutputOptions {
  output?: string;
}

interface OdataOptions extends OutputOptions {
  format?: 'text' | 'json' | 'markdown' | 'sarif';
  failOn?: 'never' | 'breaking' | 'risky' | 'any';
  annotations?: boolean;
  baselineLabel?: string;
  currentLabel?: string;
}

interface DestinationOptions extends OutputOptions {
  format?: 'text' | 'json' | 'markdown';
  source?: string[];
  serviceKey?: string;
  defaultEnv?: string;
  cdsPrivate?: string;
  userToken?: string;
  destinationJson?: string;
  probe?: boolean;
  probeMethod?: string;
  all?: boolean;
  offline?: boolean;
  showSecrets?: boolean;
  fail?: boolean;
}

interface MemoryOptions {
  json?: boolean;
  warnAt?: string;
  interval?: string;
  heapSnapshot?: boolean;
  snapshotPath?: string;
  events?: string;
  logs?: string;
  appText?: string;
  limit?: string;
  observedRss?: string;
}

interface DriftOptions extends OutputOptions {
  format?: DriftFormat;
  rules?: string;
  fail?: boolean;
}

interface SnapshotOptions {
  out?: string;
  destinations?: string;
}

interface I18nOptions extends OutputOptions {
  format?: 'text' | 'json' | 'markdown';
  langs?: string;
  defaultLang?: string;
  failOn?: string;
  fail?: boolean;
  ignore?: string[];
}

interface UsersOptions {
  project?: string;
  json?: boolean;
}

interface ScanOptions {
  metadata?: string;
  baseline?: string;
  failOn?: OdataOptions['failOn'];
  json?: boolean;
}

const program = new Command();
program
  .name('btp-health-check')
  .description(
    'Find and explain common SAP BTP, CAP and Cloud Foundry application errors: OData contract changes, destination failures, exit-137 memory kills, CF drift, missing i18n keys and mocked users.'
  )
  .version(readVersion())
  .showHelpAfterError();

program
  .command('odata')
  .alias('odata-contract-diff')
  .description('Compare two OData $metadata documents and classify breaking changes.')
  .argument('<baseline>', 'baseline metadata file or URL')
  .argument('<current>', 'current metadata file or URL')
  .option('--format <format>', 'text, json, markdown or sarif', 'text')
  .option('--fail-on <threshold>', 'never, breaking, risky or any', 'breaking')
  .option('--annotations', 'include annotation changes')
  .option('--baseline-label <label>')
  .option('--current-label <label>')
  .option('--output <file>', 'write the report to a file')
  .action(async (baseline: string, current: string, options: OdataOptions) => {
    await run(async () => {
      const [baselineXml, currentXml] = await Promise.all([
        loadMetadata(baseline),
        loadMetadata(current),
      ]);
      const report = diffModels(parseMetadataXml(baselineXml), parseMetadataXml(currentXml), {
        baselineLabel: options.baselineLabel ?? baseline,
        currentLabel: options.currentLabel ?? current,
        includeAnnotations: options.annotations,
      });
      emit(renderDiffReport(report, options.format ?? 'text'), options.output);

      if (thresholdReached(report.summary, options.failOn ?? 'breaking')) {
        process.exitCode = 1;
      }
    });
  });

program
  .command('destination')
  .alias('btp-health-check')
  .description('Explain why a BTP destination call fails, check by check.')
  .argument('<name>', 'destination name')
  .option('--source <file>', 'service-key or VCAP_SERVICES JSON file', collect)
  .option('--service-key <file>', 'service-key JSON file')
  .option('--default-env <file>', 'default-env.json file')
  .option('--cds-private <file>', '.cdsrc-private.json file')
  .option('--user-token <file-or-token>', 'user JWT file or compact token')
  .option('--destination-json <file-or-json>', 'offline Find Destination response')
  .option('--probe', 'make a read-only request to the destination URL')
  .option('--probe-method <method>', 'HTTP method for the probe', 'GET')
  .option('--all', 'run every check instead of stopping at the first failure')
  .option('--offline', 'skip network calls')
  .option('--show-secrets', 'show authToken values in the report')
  .option('--format <format>', 'text, json or markdown', 'text')
  .option('--no-fail', 'exit 0 even when the destination fails')
  .option('--output <file>')
  .action(async (name: string, options: DestinationOptions) => {
    await run(async () => {
      const sourceFiles = [
        ...(options.source ?? []),
        ...(options.serviceKey ? [options.serviceKey] : []),
        ...(options.defaultEnv ? [options.defaultEnv] : []),
        ...(options.cdsPrivate ? [options.cdsPrivate] : []),
      ];
      const bindings = await loadBindings({
        sourceFiles: sourceFiles.length > 0 ? sourceFiles : undefined,
        includeDefaultFiles: sourceFiles.length === 0,
      });
      const userToken = options.userToken ? readFlexible(options.userToken) : undefined;
      const destinationJson = options.destinationJson
        ? readFlexible(options.destinationJson)
        : undefined;
      const report = await diagnoseDestination(name, {
        bindings,
        userToken,
        destinationJson,
        probe: options.probe,
        probeMethod: options.probeMethod,
        all: options.all,
        offline: options.offline,
        showSecrets: options.showSecrets,
      });
      emit(renderDestinationReport(report, options.format ?? 'text'), options.output);

      if (report.status === 'fail' && options.fail !== false) {
        process.exitCode = 1;
      }
    });
  });

program
  .command('memory')
  .alias('cf-node-memory-guard')
  .description('Explain exit-137 kills and recommend container and V8 memory settings.')
  .argument('<action>', 'status, watch, explain or suggest')
  .argument('[app]', 'Cloud Foundry app name for explain/suggest')
  .option('--json', 'JSON output for status and suggest')
  .option('--warn-at <list>', 'comma-separated ratios', '0.8,0.9')
  .option('--interval <ms>', 'sampling interval for watch', '15000')
  .option('--heap-snapshot', 'write a heap snapshot at the last threshold')
  .option('--snapshot-path <file>', 'heap snapshot path')
  .option('--app-text <file>', 'saved cf app output file')
  .option('--events <file>', 'cf events output file')
  .option('--logs <file>', 'cf logs output file')
  .option('--limit <bytes>', 'container limit in bytes or with K/M/G suffix')
  .option('--observed-rss <mb>', 'observed RSS in MB for suggest')
  .action(async (action: string, app: string | undefined, options: MemoryOptions) => {
    await run(async () => {
      await runMemory(action, app, options);
    });
  });

program
  .command('drift')
  .alias('cf-env-drift')
  .description('Compare CF spaces/apps or two saved snapshots.')
  .argument('<left>', 'left snapshot JSON')
  .argument('<right>', 'right snapshot JSON')
  .option('--rules <file>', 'JSON file with expected/ignore path rules')
  .option('--format <format>', 'text, json, markdown or html', 'text')
  .option('--no-fail', 'exit 0 even when unexpected drift exists')
  .option('--output <file>')
  .action(async (left: string, right: string, options: DriftOptions) => {
    await run(async () => {
      const leftSnapshot = normalizeSnapshot(readJson(left));
      const rightSnapshot = normalizeSnapshot(readJson(right));
      const rules = options.rules ? readRules(options.rules) : {};
      const report = compareSnapshots(leftSnapshot, rightSnapshot, rules);
      emit(renderDriftReport(report, options.format ?? 'text'), options.output);

      if (hasUnexpectedDrift(report) && options.fail !== false) {
        process.exitCode = 1;
      }
    });
  });

program
  .command('snapshot')
  .description('Collect a redacted CF snapshot through cf curl.')
  .argument('<app>', 'Cloud Foundry app name')
  .option('--out <file>', 'write the snapshot to a file', '-')
  .option('--destinations <file>', 'JSON array of destination snapshots to include')
  .action(async (app: string, options: SnapshotOptions) => {
    await run(async () => {
      const destinations = options.destinations
        ? readDestinations(options.destinations)
        : undefined;
      const snapshot = collectCfSnapshot(app, { destinations });
      emit(`${JSON.stringify(snapshot, null, 2)}\n`, options.out === '-' ? undefined : options.out);
    });
  });

program
  .command('i18n')
  .alias('cds-i18n-check')
  .description('Check missing, unused and duplicate i18n keys across CDS and UI5.')
  .argument('[root]', 'project root', '.')
  .option('--format <format>', 'text, json or markdown', 'text')
  .option('--langs <list>', 'comma-separated languages to check')
  .option('--default-lang <lang>', 'baseline language', 'en')
  .option('--fail-on <list>', 'missing, unused, duplicate, extra, empty', 'missing,duplicate')
  .option('--ignore <file>', 'file to ignore', collect)
  .option('--no-fail', 'exit 0 even when selected issues are found')
  .option('--output <file>')
  .action(async (root: string | undefined, options: I18nOptions) => {
    await run(async () => {
      const report = checkI18n({
        root: root ?? '.',
        langs: splitList(options.langs),
        defaultLang: options.defaultLang,
        ignore: options.ignore,
      });
      emit(renderI18nReport(report, options.format ?? 'text'), options.output);

      if (failsOn(report, parseIssueList(options.failOn)) && options.fail !== false) {
        process.exitCode = 1;
      }
    });
  });

program
  .command('users')
  .alias('cds-dev-users')
  .description('Show the mocked CAP users and the dev switcher endpoints.')
  .option('--project <dir>', 'CAP project root', '.')
  .option('--json', 'JSON output')
  .action((options: UsersOptions) => {
    const project = path.resolve(options.project ?? '.');
    const users = readProjectUsers(project);
    const base =
      '\nEndpoints (when the CAP plugin is active in a mocked profile):\n  /-/users   list and switch users\n  /-/logout  force anonymous access\n';

    if (options.json) {
      process.stdout.write(`${JSON.stringify({ project, users }, null, 2)}\n`);
      return;
    }

    const lines = [`Mocked CAP users in ${project}`, ''];

    for (const user of users) {
      lines.push(
        `- ${user.id}${user.tenant ? ` [tenant ${user.tenant}]` : ''}${
          user.roles.length ? ` roles: ${user.roles.join(', ')}` : ''
        }`
      );
    }

    lines.push(base);
    process.stdout.write(`${lines.join('\n')}\n`);
  });

program
  .command('scan')
  .description('Run local project checks (i18n and optional OData diff).')
  .argument('[root]', 'project root', '.')
  .option('--metadata <file>', 'current $metadata file')
  .option('--baseline <file>', 'baseline $metadata file')
  .option('--fail-on <threshold>', 'never, breaking, risky or any', 'breaking')
  .option('--json', 'JSON output')
  .action(async (root: string | undefined, options: ScanOptions) => {
    await run(async () => {
      const projectRoot = path.resolve(root ?? '.');
      const project = await scanProject(projectRoot);
      let diff: ReturnType<typeof diffModels> | undefined;

      if (options.metadata && options.baseline) {
        const [baselineXml, currentXml] = await Promise.all([
          loadMetadata(options.baseline),
          loadMetadata(options.metadata),
        ]);
        diff = diffModels(parseMetadataXml(baselineXml), parseMetadataXml(currentXml), {
          baselineLabel: options.baseline,
          currentLabel: options.metadata,
        });
      }

      if (options.json) {
        process.stdout.write(`${JSON.stringify({ project, diff }, null, 2)}\n`);
      } else {
        process.stdout.write(
          `Project scan: ${projectRoot}\nStatus: ${project.status.toUpperCase()}\n\n`
        );

        for (const check of project.checks) {
          process.stdout.write(`- ${check.name}: ${check.status} (${check.findings} findings)\n`);
        }

        if (project.i18n.findings.length > 0) {
          process.stdout.write(`\n${renderI18nReport(project.i18n, 'text')}`);
        }

        if (diff) {
          process.stdout.write(`\n${renderDiffReport(diff, 'text')}`);
        }
      }

      if (project.status === 'fail') {
        process.exitCode = 1;
      }

      if (diff && thresholdReached(diff.summary, options.failOn ?? 'breaking')) {
        process.exitCode = 1;
      }
    });
  });

injectAlias(process.argv);

program.parseAsync(process.argv).catch((error: unknown) => {
  process.stderr.write(`btp-health-check: ${errorMessage(error)}\n`);
  process.exitCode = 1;
});

function injectAlias(argv: string[]): void {
  const invoked = path.basename(argv[1] ?? '', path.extname(argv[1] ?? ''));
  const aliases: Record<string, string> = {
    'odata-contract-diff': 'odata',
    'cf-node-memory-guard': 'memory',
    'cf-env-drift': 'drift',
    'cds-i18n-check': 'i18n',
    'cds-dev-users': 'users',
  };
  const command = aliases[invoked];

  if (command && argv[2] !== command) {
    argv.splice(2, 0, command);
  }
}

async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    process.stderr.write(`btp-health-check: ${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}

async function runMemory(
  action: string,
  app: string | undefined,
  options: MemoryOptions
): Promise<void> {
  const warnAt = parseNumbers(options.warnAt);

  if (action === 'status') {
    const sample = sampleMemory();
    const analysis = analyzeMemorySample(sample, { warnAt });

    if (options.json) {
      process.stdout.write(`${JSON.stringify({ sample, analysis }, null, 2)}\n`);
    } else {
      process.stdout.write(renderMemoryAnalysis(sample, analysis));
    }

    if (analysis.status === 'fail') {
      process.exitCode = 1;
    }

    return;
  }

  if (action === 'watch') {
    const intervalMs = Number(options.interval);
    const handle = startMemoryGuard({
      intervalMs: Number.isFinite(intervalMs) ? intervalMs : 15000,
      warnAt,
      heapSnapshot: options.heapSnapshot,
      heapSnapshotPath: options.snapshotPath,
      onSample: (sample) => {
        const analysis = analyzeMemorySample(sample, { warnAt });
        process.stdout.write(renderMemoryAnalysis(sample, analysis));
        process.stdout.write('\n');
      },
    });
    const keepAlive = setInterval(() => undefined, 2 ** 30);

    await new Promise<void>((resolve) => {
      process.once('SIGINT', () => {
        clearInterval(keepAlive);
        handle.stop();
        resolve();
      });
    });
    return;
  }

  if (action !== 'explain' && action !== 'suggest') {
    throw new Error(`Unknown memory action "${action}". Use status, watch, explain or suggest.`);
  }

  const appText = options.appText
    ? readOptional(options.appText)
    : app
      ? tryRunner(['app', app])
      : undefined;
  const eventsText = options.events
    ? readOptional(options.events)
    : app
      ? tryRunner(['events', app])
      : undefined;
  const logs = options.logs ? readOptional(options.logs) : undefined;
  const limitBytes = options.limit ? parseBytes(options.limit) : undefined;
  const analysis = explainCfCrash({
    appText,
    eventsText: `${eventsText ?? ''}\n${appText ?? ''}\n${logs ?? ''}`,
    limitBytes,
    execArgv: process.execArgv,
  });

  if (options.observedRss) {
    const observedBytes = Number(options.observedRss) * 1024 ** 2;
    const recommended = Math.ceil((observedBytes * 1.5) / 1024 ** 2);
    analysis.recommendation = {
      ...analysis.recommendation,
      recommendedMaxOldSpaceMb: Math.max(64, Math.floor(recommended * 0.75)),
      recommendedContainerMemoryMb: recommended,
      command: `node --max-old-space-size=${Math.max(64, Math.floor(recommended * 0.75))}`,
    };
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
  } else {
    process.stdout.write(renderMemoryAnalysis(undefined, analysis));
  }

  if (analysis.status === 'fail') {
    process.exitCode = 1;
  }
}

function readProjectUsers(project: string): DevUser[] {
  const requires: Record<string, unknown> = {};
  const files = ['package.json', '.cdsrc.json', '.cdsrc-private.json'];

  for (const file of files) {
    const full = path.join(project, file);

    if (!existsSync(full)) {
      continue;
    }

    const parsed = JSON.parse(readFileSync(full, 'utf8')) as unknown;

    if (!isRecord(parsed)) {
      continue;
    }

    const cds = file === 'package.json' && isRecord(parsed.cds) ? parsed.cds : parsed;

    if (isRecord(cds.requires)) {
      Object.assign(requires, cds.requires);
    }
  }

  const auth = isRecord(requires.auth) ? requires.auth : undefined;
  const users = isRecord(auth?.users) ? auth.users : DEFAULT_USERS;
  const fakeCds = {
    env: {
      production: false,
      requires: { auth: { kind: 'mocked', users } },
    },
    log: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    }),
  } as unknown as CdsRuntime;

  return listMockedUsers(fakeCds);
}

const DEFAULT_USERS: Record<string, unknown> = {
  alice: { tenant: 't1', roles: ['admin'] },
  bob: { tenant: 't1', roles: ['cds.ExtensionDeveloper'] },
  carol: { tenant: 't1', roles: ['admin', 'cds.ExtensionDeveloper'] },
  dave: { tenant: 't1', roles: ['admin'] },
  erin: { tenant: 't2', roles: ['admin', 'cds.ExtensionDeveloper'] },
  fred: { tenant: 't2' },
  me: { tenant: 't1' },
  yves: { roles: ['internal-user'] },
};

function readFlexible(value: string): string {
  if (existsSync(value)) {
    return readFileSync(value, 'utf8').trim();
  }

  return value;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8')) as unknown;
}

function readRules(file: string): DriftRules {
  const parsed = readJson(file);

  if (Array.isArray(parsed)) {
    return { expected: parsed as DriftRules['expected'] };
  }

  return isRecord(parsed) ? (parsed as DriftRules) : {};
}

function readDestinations(file: string): CfDestination[] {
  const parsed = readJson(file);

  if (!Array.isArray(parsed)) {
    throw new Error('The destinations file must contain a JSON array.');
  }

  return parsed.filter(isRecord).map((entry) => ({
    name: typeof entry.name === 'string' ? entry.name : 'unnamed',
    properties: isRecord(entry.properties)
      ? Object.fromEntries(
          Object.entries(entry.properties).map(([key, value]) => [key, String(value)])
        )
      : {},
  }));
}

function readOptional(file: string | undefined): string | undefined {
  return file && existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

function tryRunner(args: string[]): string | undefined {
  try {
    return cfCliRunner(args);
  } catch {
    return undefined;
  }
}

function emit(text: string, output: string | undefined): void {
  if (output) {
    writeFileSync(output, text);
  } else {
    process.stdout.write(text);
  }
}

function thresholdReached(
  summary: { breaking: number; risky: number; total: number },
  failOn: OdataOptions['failOn']
): boolean {
  if (failOn === 'never') {
    return false;
  }

  if (failOn === 'any') {
    return summary.total > 0;
  }

  if (failOn === 'breaking') {
    return summary.breaking > 0;
  }

  return summary.breaking + summary.risky > 0;
}

function parseNumbers(value: string | undefined): number[] | undefined {
  if (!value) {
    return undefined;
  }

  return value
    .split(',')
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isFinite(entry) && entry > 0 && entry < 1);
}

function parseBytes(value: string): number | undefined {
  const match = value.trim().match(/^([\d.]+)\s*([KMGT]?)B?$/i);

  if (!match) {
    return undefined;
  }

  const unit = (match[2] ?? '').toUpperCase();
  const factor =
    unit === 'T'
      ? 1024 ** 4
      : unit === 'G'
        ? 1024 ** 3
        : unit === 'M'
          ? 1024 ** 2
          : unit === 'K'
            ? 1024
            : 1;

  return Math.round(Number(match[1]) * factor);
}

function splitList(value: string | undefined): string[] | undefined {
  return value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
