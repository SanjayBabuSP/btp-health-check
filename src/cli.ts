#!/usr/bin/env node

import { Command, CommanderError, Option } from 'commander';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { auditCapProject } from './audit/scan';
import { renderAuditHtml, renderAuditMarkdown, renderAuditText } from './audit/render';
import { AUDIT_CATEGORY_IDS, type AuditCategoryId } from './audit/types';
import { listMockedUsers, type DevUser } from './dev-users/users';
import { diagnoseDestination } from './destination/diagnose';
import { renderDestinationReport } from './destination/render';
import { loadBindings } from './destination/sources';
import { cfCliRunner, collectCfSnapshot, normalizeSnapshot } from './drift/cf';
import { compareSnapshots, hasUnexpectedDrift } from './drift/compare';
import { renderDriftReport } from './drift/render';
import type { CfDestination, DriftRules } from './drift/types';
import type { DriftFormat } from './drift/render';
import { assertAllowedCliArgs } from './cf/allowlist';
import { registerCfInspectCommands, registerDoctorCommand } from './cli/cf-inspect';
import { assessApp, assessSpace } from './cf/assess';
import { CfApiError, createCfClient, friendlyCfError } from './cf/client';
import type { CfClient } from './cf/client';
import { loadAppBindings, loadAppDestinations } from './cf/destination';
import { collectAppEvidence, collectSpaceEvidence } from './cf/evidence';
import { openFixtureBundle, recordAppBundle } from './cf/record';
import { renderCfAssessment, failsCfAssessment } from './cf/render';
import { runPreflight } from './cf/preflight';
import { readProjectRequirements } from './cf/project';
import { redactText } from './cf/redact';
import type { CfAssessmentReport, CfEnvironment, CfTargetInfo } from './cf/types';
import type { BindingCollection } from './destination/types';
import { checkI18n, failsOn, parseIssueList } from './i18n/check';
import { renderI18nReport } from './i18n/render';
import {
  analyzeMemorySample,
  explainCfCrash,
  renderMemoryAnalysis,
  sampleMemory,
} from './memory/analyze';
import { parseMaxOldSpaceSize, recommendMemoryFromPeak } from './memory/cgroup';
import { startMemoryGuard } from './memory/sampler';
import { diffModels } from './odata/diff';
import { loadMetadata, parseMetadataXml } from './odata/metadata';
import { renderDiffReport } from './odata/render';
import { scanProject } from './health/project';
import type { CdsRuntime } from './types';
import { errorMessage, isRecord } from './utils';
import {
  fromAuditReport,
  fromCfAssessment,
  fromDestinationReport,
  fromDiffReport,
  fromDriftReport,
  fromI18nReport,
  fromMemoryAnalysis,
  fromProjectHealth,
  fromUsers,
  mergeReports,
} from './report/adapters';
import {
  renderLlm,
  renderReportJson,
  renderReportMarkdown,
  renderReportText,
  renderSarif,
} from './report/render';
import type { Report } from './report/types';

type CommandFormat = 'text' | 'json' | 'markdown' | 'sarif' | 'llm';

interface OutputOptions {
  output?: string;
}

interface OdataOptions extends OutputOptions {
  format?: CommandFormat;
  failOn?: 'never' | 'breaking' | 'risky' | 'any';
  annotations?: boolean;
  baselineLabel?: string;
  currentLabel?: string;
}

interface DestinationOptions extends OutputOptions {
  format?: CommandFormat;
  app?: string;
  space?: string;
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

interface MemoryOptions extends OutputOptions {
  format?: CommandFormat;
  json?: boolean;
  warnAt?: string;
  interval?: string;
  heapSnapshot?: boolean;
  snapshotPath?: string;
  events?: string;
  logs?: string | boolean;
  appText?: string;
  limit?: string;
  observedRss?: string;
  space?: string;
}

interface DriftOptions extends OutputOptions {
  format?: DriftFormat | 'sarif' | 'llm';
  rules?: string;
  fail?: boolean;
}

interface SnapshotOptions {
  out?: string;
  destinations?: string;
}

interface I18nOptions extends OutputOptions {
  format?: CommandFormat;
  langs?: string;
  defaultLang?: string;
  failOn?: string;
  fail?: boolean;
  ignore?: string[];
}

interface UsersOptions extends OutputOptions {
  project?: string;
  format?: CommandFormat;
  json?: boolean;
}

interface ScanOptions extends OutputOptions {
  metadata?: string;
  baseline?: string;
  failOn?: OdataOptions['failOn'];
  format?: CommandFormat;
  json?: boolean;
  app?: string;
  space?: string;
  from?: string;
  env?: CfEnvironment;
}

interface AuditCliOptions extends OutputOptions {
  format?: string;
  failOn?: 'fail' | 'warn' | 'none';
  minScore?: string;
  category?: string;
}

interface AppOptions extends OutputOptions {
  format?: CommandFormat;
  failOn?: 'fail' | 'warn';
  env?: CfEnvironment;
  project?: string;
  probe?: boolean;
  from?: string;
  space?: string;
}

interface SpaceOptions extends OutputOptions {
  format?: CommandFormat;
  failOn?: 'fail' | 'warn';
  env?: CfEnvironment;
  deep?: boolean;
  space?: string;
}

interface CfRecordOptions {
  out?: string;
  space?: string;
}

const EXIT_FINDINGS = 1;
const EXIT_USAGE = 2;

const program = new Command();
program
  .exitOverride()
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
  .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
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
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
      const envelope = fromDiffReport(report, { command: 'odata' });
      emit(
        renderCommandReport(envelope, format, {
          text: renderDiffReport(report, 'text'),
          markdown: renderDiffReport(report, 'markdown'),
          sarif: renderDiffReport(report, 'sarif'),
        }),
        options.output
      );

      if (thresholdReached(report.summary, options.failOn ?? 'breaking')) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('destination')
  .description('Explain why a BTP destination call fails, check by check.')
  .argument('<name>', 'destination name')
  .option('--source <file>', 'service-key or VCAP_SERVICES JSON file', collect)
  .option('--app <name>', 'load credentials from a deployed CF app')
  .option('--space <name>', 'space name when --app is ambiguous')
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
  .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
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
      const bindings = options.app
        ? await loadAppCredentials(options.app, options.space)
        : await loadBindings({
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
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
      const envelope = fromDestinationReport(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderDestinationReport(report, 'text'),
          markdown: renderDestinationReport(report, 'markdown'),
        }),
        options.output
      );

      if (report.status === 'fail' && options.fail !== false) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('app')
  .description(
    'Assess a deployed Cloud Foundry app for availability, memory, bindings, routes and runtime risk.'
  )
  .argument('<name>', 'Cloud Foundry app name')
  .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
  .option('--fail-on <threshold>', 'fail or warn', 'fail')
  .option('--env <env>', 'dev, qa or prod', 'dev')
  .option('--project <dir>', 'project root for mta.yaml/package.json cross-checks')
  .option('--probe', 'GET each route to check reachability')
  .option('--from <dir>', 'replay a recorded CF bundle')
  .option('--space <name>', 'space name to disambiguate the app')
  .option('--output <file>')
  .action(async (name: string, options: AppOptions) => {
    await run(async () => {
      const report = await runAppAssessment(name, options);
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
      const envelope = fromCfAssessment(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderCfAssessment(report, 'text'),
          markdown: renderCfAssessment(report, 'markdown'),
          sarif: renderCfAssessment(report, 'sarif'),
        }),
        options.output
      );

      if (failsCfAssessment(report, options.failOn ?? 'fail')) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('space')
  .description('Assess the targeted Cloud Foundry space: apps, services, routes, keys and quota.')
  .option('--space <name>', 'space name (defaults to the cf target)')
  .option('--deep', 'run the full app assessment for each app')
  .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
  .option('--fail-on <threshold>', 'fail or warn', 'fail')
  .option('--env <env>', 'dev, qa or prod', 'dev')
  .option('--output <file>')
  .action(async (options: SpaceOptions) => {
    await run(async () => {
      const report = await runSpaceAssessment(options);
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
      const envelope = fromCfAssessment(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderCfAssessment(report, 'text'),
          markdown: renderCfAssessment(report, 'markdown'),
          sarif: renderCfAssessment(report, 'sarif'),
        }),
        options.output
      );

      if (failsCfAssessment(report, options.failOn ?? 'fail')) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('memory')
  .alias('cf-node-memory-guard')
  .description('Explain exit-137 kills and recommend container and V8 memory settings.')
  .argument('<action>', 'status, watch, explain or suggest')
  .argument('[app]', 'Cloud Foundry app name for explain/suggest')
  .option('--format <format>', 'text, json, markdown, sarif or llm')
  .addOption(new Option('--json', 'deprecated alias for --format json').hideHelp())
  .option('--output <file>', 'write the report to a file')
  .option('--warn-at <list>', 'comma-separated ratios', '0.8,0.9')
  .option('--interval <ms>', 'sampling interval for watch', '15000')
  .option('--heap-snapshot', 'write a heap snapshot at the last threshold')
  .option('--snapshot-path <file>', 'heap snapshot path')
  .option('--app-text <file>', 'saved cf app output file')
  .option('--events <file>', 'cf events output file')
  .option('--logs <file>', 'cf logs output file')
  .option('--no-logs', 'skip cf logs --recent for explain/suggest')
  .option('--space <name>', 'space name for explain/suggest')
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
  .option('--format <format>', 'text, json, markdown, html, sarif or llm', 'text')
  .option('--no-fail', 'exit 0 even when unexpected drift exists')
  .option('--output <file>')
  .action(async (left: string, right: string, options: DriftOptions) => {
    await run(async () => {
      const leftSnapshot = normalizeSnapshot(readJson(left));
      const rightSnapshot = normalizeSnapshot(readJson(right));
      const rules = options.rules ? readRules(options.rules) : {};
      const report = compareSnapshots(leftSnapshot, rightSnapshot, rules);
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'html',
        'sarif',
        'llm',
      ]);
      const envelope = fromDriftReport(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderDriftReport(report, 'text'),
          markdown: renderDriftReport(report, 'markdown'),
          html: renderDriftReport(report, 'html'),
        }),
        options.output
      );

      if (hasUnexpectedDrift(report) && options.fail !== false) {
        process.exitCode = EXIT_FINDINGS;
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
      const snapshot = await collectCfSnapshot(app, { destinations, onWarning: warnCf });
      emit(`${JSON.stringify(snapshot, null, 2)}\n`, options.out === '-' ? undefined : options.out);
    });
  });

const cf = program.command('cf').description('Read-only Cloud Foundry helpers.');

registerCfInspectCommands(cf);

registerDoctorCommand(program);

cf.command('record <app>')
  .description('Record a redacted, offline bundle for `app <name> --from`.')
  .option('--out <dir>', 'bundle directory')
  .option('--space <name>', 'space name when the app name is ambiguous')
  .option(
    '--include <list>',
    'tasks,builds,packages,droplets,revisions,sidecars,events,logs',
    'tasks,builds,packages,droplets,revisions,sidecars,events,logs'
  )
  .action(async (app: string, options: CfRecordOptions & { include?: string }) => {
    await run(async () => {
      const dir = path.resolve(options.out ?? `${app}-cf-bundle`);
      const result = await recordAppBundle({
        app,
        dir,
        spaceName: options.space,
        include: options.include?.split(',').map((entry) => entry.trim()),
        onWarning: warnCf,
      });
      process.stdout.write(
        `Recorded ${result.index.requests.length} read-only response(s) for ${app} in ${dir}\n`
      );
    });
  });

program
  .command('i18n')
  .alias('cds-i18n-check')
  .description('Check missing, unused and duplicate i18n keys across CDS and UI5.')
  .argument('[root]', 'project root', '.')
  .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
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
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
      const envelope = fromI18nReport(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderI18nReport(report, 'text'),
          markdown: renderI18nReport(report, 'markdown'),
        }),
        options.output
      );

      if (failsOn(report, parseIssueList(options.failOn)) && options.fail !== false) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('users')
  .alias('cds-dev-users')
  .description('Show the mocked CAP users and the dev switcher endpoints.')
  .option('--project <dir>', 'CAP project root', '.')
  .option('--format <format>', 'text, json, markdown, sarif or llm')
  .addOption(new Option('--json', 'deprecated alias for --format json').hideHelp())
  .option('--output <file>')
  .action((options: UsersOptions) => {
    const format = resolveDeprecatedFormat(options.format, options.json, [
      'text',
      'json',
      'markdown',
      'sarif',
      'llm',
    ]);
    const project = path.resolve(options.project ?? '.');
    const users = readProjectUsers(project);
    const base =
      '\nEndpoints (when the CAP plugin is active in a mocked profile):\n  /-/users   list and switch users\n  /-/logout  force anonymous access\n';

    if (format === 'text') {
      const lines = [`Mocked CAP users in ${project}`, ''];

      for (const user of users) {
        lines.push(
          `- ${user.id}${user.tenant ? ` [tenant ${user.tenant}]` : ''}${
            user.roles.length ? ` roles: ${user.roles.join(', ')}` : ''
          }`
        );
      }

      lines.push(base);
      emit(`${lines.join('\n')}\n`, options.output);
      return;
    }

    emit(renderCommandReport(fromUsers(project, users), format), options.output);
  });

program
  .command('scan')
  .description(
    'Run local project checks (i18n, OData diff) and optional Cloud Foundry assessments.'
  )
  .argument('[root]', 'project root', '.')
  .option('--metadata <file>', 'current $metadata file')
  .option('--baseline <file>', 'baseline $metadata file')
  .option('--fail-on <threshold>', 'never, breaking, risky or any', 'breaking')
  .option('--app <name>', 'also assess a deployed Cloud Foundry app')
  .option('--space <name>', 'also assess a Cloud Foundry space')
  .option('--from <dir>', 'replay a recorded CF bundle for --app')
  .option('--env <env>', 'dev, qa or prod', 'dev')
  .option('--format <format>', 'text, json, markdown, sarif or llm')
  .addOption(new Option('--json', 'deprecated alias for --format json').hideHelp())
  .option('--output <file>')
  .action(async (root: string | undefined, options: ScanOptions) => {
    await run(async () => {
      const format = resolveDeprecatedFormat(options.format, options.json, [
        'text',
        'json',
        'markdown',
        'sarif',
        'llm',
      ]);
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

      const cfReport = options.app
        ? await runAppAssessment(options.app, {
            format: 'json',
            env: options.env,
            from: options.from,
            space: options.space,
          })
        : options.space
          ? await runSpaceAssessment({
              format: 'json',
              env: options.env,
              space: options.space,
            })
          : undefined;

      const reports = [
        fromProjectHealth(project, { command: 'scan', subject: projectRoot }),
        ...(diff ? [fromDiffReport(diff, { command: 'scan' })] : []),
        ...(cfReport ? [fromCfAssessment(cfReport, { command: 'scan' })] : []),
      ];
      const envelope = mergeReports('scan', reports, {
        subject: projectRoot,
        data: { project, diff, cf: cfReport },
      });

      if (format === 'text') {
        const lines = [
          `Project scan: ${projectRoot}`,
          `Status: ${project.status.toUpperCase()}`,
          '',
        ];

        for (const check of project.checks) {
          lines.push(`- ${check.name}: ${check.status} (${check.findings} findings)`);
        }

        if (project.i18n.findings.length > 0) {
          lines.push('', renderI18nReport(project.i18n, 'text'));
        }

        if (diff) {
          lines.push('', renderDiffReport(diff, 'text'));
        }

        if (cfReport) {
          lines.push('', renderCfAssessment(cfReport, 'text'));
        }

        emit(`${lines.join('\n')}\n`, options.output);
      } else {
        emit(renderCommandReport(envelope, format), options.output);
      }

      if (project.status === 'fail' || (cfReport && cfReport.status === 'fail')) {
        process.exitCode = EXIT_FINDINGS;
      }

      if (diff && thresholdReached(diff.summary, options.failOn ?? 'breaking')) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
  });

program
  .command('audit')
  .description(
    'Audit a CAP project against SAP Node.js best practices and score it like Lighthouse.'
  )
  .argument('[root]', 'CAP project root', '.')
  .option('--format <format>', 'text, json, markdown, html, sarif or llm', 'text')
  .option('--fail-on <threshold>', 'fail, warn or none', 'fail')
  .option('--min-score <score>', 'fail when the overall score is below 0-100')
  .option('--category <list>', 'comma-separated categories to run')
  .option('--output <file>')
  .action(async (root: string | undefined, options: AuditCliOptions) => {
    await run(async () => {
      const format = parseCommandFormat(options.format, [
        'text',
        'json',
        'markdown',
        'html',
        'sarif',
        'llm',
      ]);
      const threshold = parseAuditThreshold(options.failOn);
      const minScore = parseMinScore(options.minScore);
      const report = auditCapProject(root ?? '.', {
        categories: parseAuditCategories(options.category),
      });
      const envelope = fromAuditReport(report);
      emit(
        renderCommandReport(envelope, format, {
          text: renderAuditText(report),
          markdown: renderAuditMarkdown(report),
          html: renderAuditHtml(report),
        }),
        options.output
      );

      if (
        (report.status === 'fail' && threshold !== 'none') ||
        (report.status === 'warn' && threshold === 'warn') ||
        (minScore !== undefined && report.score < minScore)
      ) {
        process.exitCode = EXIT_FINDINGS;
      }
    });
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
    const message = error instanceof CfApiError ? friendlyCfError(error) : errorMessage(error);
    process.stderr.write(`btp-health-check: ${message}\n`);
    process.exitCode = EXIT_USAGE;
  }
}

async function runMemory(
  action: string,
  app: string | undefined,
  options: MemoryOptions
): Promise<void> {
  const warnAt = parseNumbers(options.warnAt);
  const format = resolveDeprecatedFormat(options.format, options.json, [
    'text',
    'json',
    'markdown',
    'sarif',
    'llm',
  ]);

  if (action === 'status') {
    const sample = sampleMemory();
    const analysis = analyzeMemorySample(sample, { warnAt });
    const envelope = fromMemoryAnalysis(analysis, { command: 'memory status' });

    emit(
      renderCommandReport(envelope, format, {
        text: renderMemoryAnalysis(sample, analysis),
      }),
      options.output
    );

    if (analysis.status === 'fail') {
      process.exitCode = EXIT_FINDINGS;
    }

    return;
  }

  if (action === 'watch') {
    if (format !== 'text' || options.output) {
      throw new Error('memory watch only supports streaming text output.');
    }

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

  const appText = options.appText ? readOptional(options.appText) : undefined;
  const eventsText = options.events ? readOptional(options.events) : undefined;
  const explicitLogs = typeof options.logs === 'string' ? readOptional(options.logs) : undefined;
  const skipLogs = options.logs === false;
  const limitBytes = options.limit ? parseBytes(options.limit) : undefined;
  const observedRssMb = options.observedRss ? Number(options.observedRss) : undefined;
  let analysis;
  const offline = Boolean(appText || eventsText || typeof options.logs === 'string');

  if (app && !offline) {
    const { client, target } = await createCfSession(options.space);
    const evidence = await collectAppEvidence(client, target, app, {
      spaceName: options.space,
    });
    const web =
      evidence.processes.find((process) => process.type === 'web') ?? evidence.processes[0];
    const webDetail = web ? (evidence.processDetails[web.type] ?? web) : undefined;
    const nodeOptions =
      evidence.env.variables.NODE_OPTIONS ??
      evidence.env.runningSelected.NODE_OPTIONS ??
      evidence.env.stagingSelected.NODE_OPTIONS;
    const fromCommand = parseMaxOldSpaceSize(webDetail?.command);
    const heapLimit = fromCommand ?? parseMaxOldSpaceSize(nodeOptions);
    const logs =
      explicitLogs ?? (skipLogs ? undefined : redactOptional(tryRunner(['logs', app, '--recent'])));
    const usage = Object.values(evidence.stats)
      .flat()
      .map((entry) => ({
        state: entry.state,
        memBytes: entry.memBytes,
        memQuotaBytes: entry.memQuotaBytes,
        uptimeSeconds: entry.uptimeSeconds,
      }));

    analysis = explainCfCrash({
      appName: app,
      appText,
      events: evidence.crashEvents,
      eventsText,
      logs,
      limitBytes: limitBytes ?? (web ? web.memoryInMb * 1024 ** 2 : undefined),
      heapLimitMb: heapLimit,
      heapLimitSource:
        heapLimit === undefined
          ? undefined
          : fromCommand !== undefined
            ? 'process.command'
            : 'NODE_OPTIONS',
      processCommand: webDetail?.command,
      nodeOptions,
      usage,
      observedRssMb,
    });
  } else {
    analysis = explainCfCrash({
      appText,
      eventsText,
      logs: explicitLogs,
      limitBytes,
      observedRssMb,
    });
  }

  if (action === 'suggest') {
    analysis.recommendation = recommendMemoryFromPeak(
      analysis.observedPeakRssBytes,
      analysis.recommendation.currentLimitBytes
    );
  }

  const envelope = fromMemoryAnalysis(analysis, { command: `memory ${action}`, subject: app });
  emit(
    renderCommandReport(envelope, format, {
      text: renderMemoryAnalysis(undefined, analysis),
    }),
    options.output
  );

  if (analysis.status === 'fail') {
    process.exitCode = EXIT_FINDINGS;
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
    assertAllowedCliArgs(args);
    return cfCliRunner(args);
  } catch {
    return undefined;
  }
}

async function createCfSession(
  spaceName?: string
): Promise<{ client: CfClient; target: CfTargetInfo }> {
  const client = createCfClient({ onWarning: warnCf });
  const preflight = await runPreflight({ client, spaceName, requireTarget: false });
  return { client, target: preflight.target };
}

async function loadAppCredentials(app: string, spaceName?: string): Promise<BindingCollection> {
  const { client, target } = await createCfSession(spaceName);
  return loadAppBindings(client, target, app, { spaceName, strict: true });
}

async function runAppAssessment(name: string, options: AppOptions): Promise<CfAssessmentReport> {
  const environment = parseCfEnvironment(options.env);
  const project = options.project
    ? readProjectRequirements(path.resolve(options.project))
    : undefined;

  if (options.from) {
    const bundle = openFixtureBundle(path.resolve(options.from));
    const evidence = await collectAppEvidence(bundle.client, bundle.target, name, {
      spaceName: options.space,
    });
    return assessApp(evidence, { env: environment, project, probe: options.probe });
  }

  const { client, target } = await createCfSession(options.space);
  const evidence = await collectAppEvidence(client, target, name, {
    spaceName: options.space,
  });
  evidence.destinations = await loadAppDestinations(client, target, name, {
    spaceName: options.space,
  });

  return assessApp(evidence, { env: environment, project, probe: options.probe });
}

async function runSpaceAssessment(options: SpaceOptions): Promise<CfAssessmentReport> {
  const { client, target } = await createCfSession(options.space);
  const evidence = await collectSpaceEvidence(client, target, {
    spaceName: options.space,
    deep: options.deep,
  });

  return assessSpace(evidence, { env: parseCfEnvironment(options.env) });
}

function warnCf(message: string): void {
  process.stderr.write(`btp-health-check: warning: ${message}\n`);
}

function parseCfEnvironment(value: string | undefined): CfEnvironment {
  if (value === undefined || value === 'dev' || value === 'qa' || value === 'prod') {
    return value ?? 'dev';
  }

  throw new Error(`Unknown environment "${value}". Use dev, qa or prod.`);
}

function redactOptional(value: string | undefined): string | undefined {
  return value ? redactText(value) : undefined;
}

function emit(text: string, output: string | undefined): void {
  if (output) {
    writeFileSync(output, text);
  } else {
    process.stdout.write(text);
  }
}

function renderCommandReport(
  report: Report,
  format: string,
  native: Partial<Record<'text' | 'markdown' | 'html' | 'sarif', string>> = {}
): string {
  switch (format) {
    case 'json':
      return renderReportJson(report);
    case 'sarif':
      return native.sarif ?? renderSarif(report);
    case 'llm':
      return renderLlm(report);
    case 'markdown':
      return native.markdown ?? renderReportMarkdown(report);
    case 'html':
      return native.html ?? renderReportMarkdown(report);
    default:
      return native.text ?? renderReportText(report);
  }
}

function parseCommandFormat(value: string | undefined, allowed: readonly string[]): string {
  if (value === undefined) {
    return allowed[0] ?? 'text';
  }

  if (!allowed.includes(value)) {
    throw new Error(`Unknown format "${value}". Use ${allowed.join(', ')}.`);
  }

  return value;
}

function resolveDeprecatedFormat(
  value: string | undefined,
  json: boolean | undefined,
  allowed: readonly string[]
): string {
  if (json === true && value === undefined) {
    process.stderr.write('btp-health-check: warning: --json is deprecated; use --format json\n');
    return 'json';
  }

  return parseCommandFormat(value, allowed);
}

function parseAuditCategories(value: string | undefined): AuditCategoryId[] | undefined {
  if (!value) {
    return undefined;
  }

  const categories = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean) as AuditCategoryId[];

  if (categories.length === 0) {
    return undefined;
  }

  const unknown = categories.filter((category) => !AUDIT_CATEGORY_IDS.includes(category));

  if (unknown.length > 0) {
    throw new Error(
      `Unknown audit categor${unknown.length === 1 ? 'y' : 'ies'} "${unknown.join(
        ', '
      )}". Use ${AUDIT_CATEGORY_IDS.join(', ')}.`
    );
  }

  return categories;
}

function parseAuditThreshold(value: string | undefined): 'fail' | 'warn' | 'none' {
  if (value === undefined || value === 'fail' || value === 'warn' || value === 'none') {
    return value ?? 'fail';
  }

  throw new Error(`Unknown audit threshold "${value}". Use fail, warn or none.`);
}

function parseMinScore(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }

  const score = Number(value);

  if (!Number.isInteger(score) || score < 0 || score > 100) {
    throw new Error(`Invalid --min-score "${value}". Use an integer from 0 to 100.`);
  }

  return score;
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

injectAlias(process.argv);

program.parseAsync(process.argv).catch((error: unknown) => {
  if (error instanceof CommanderError) {
    process.exitCode = error.exitCode === 0 ? 0 : EXIT_USAGE;
    return;
  }

  process.stderr.write(`btp-health-check: ${errorMessage(error)}\n`);
  process.exitCode = EXIT_USAGE;
});
