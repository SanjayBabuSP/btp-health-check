import type { Command } from 'commander';
import { writeFileSync } from 'node:fs';
import { createCfInspector } from '../cf/inspect';
import { renderInspectText } from '../cf/inspect/render';
import { CfApiError, friendlyCfError } from '../cf/client';
import { redactText } from '../cf/redact';
import type { CfEnvironment } from '../cf/types';
import { renderLlm, renderReport, renderSarif } from '../report/render';
import type { ReportFormat } from '../report/render';
import type { Report } from '../report/types';
import { errorMessage, isRecord } from '../utils';

interface InspectOptions {
  format?: string;
  output?: string;
  from?: string;
  space?: string;
  env?: CfEnvironment;
  failOn?: 'fail' | 'warn';
  errors?: boolean;
  source?: string[];
  types?: string;
  limit?: string;
  since?: string;
}

/** Registers every read-only `cf` parity command below the `cf` command. */
export function registerCfInspectCommands(cf: Command): void {
  add(cf, 'target', 'Show the current CF API, org, space and token expiry.', [], () =>
    createFromOptions({}).target()
  );

  add(cf, 'whoami', 'Show the current user roles and predicted permission skips.', [], () =>
    createFromOptions({}).whoami()
  );

  add(cf, 'apps', 'List apps with instances, memory and crash analysis.', [], () =>
    createFromOptions({}).apps()
  );

  add(
    cf,
    'app <app>',
    'Show per-instance CPU, memory, disk, log rate and uptime for one app.',
    [],
    (app, options) => createFromOptions(options).app(requireArgument(app))
  );

  add(
    cf,
    'env <app>',
    'Show redacted environment variables and VCAP_SERVICES labels.',
    [],
    (app, options) => createFromOptions(options).env(requireArgument(app))
  );

  add(
    cf,
    'events <app>',
    'Show all recent audit events and detect crash bursts.',
    [
      ['--types <list>', 'comma-separated audit event types'],
      ['--limit <n>', 'maximum events', '100'],
    ],
    (app, options) =>
      createFromOptions(options).events(requireArgument(app), {
        types: splitList(options.types),
        limit: numberOr(options.limit, 100),
      })
  );

  add(
    cf,
    'logs <app>',
    'Read and analyse `cf logs <app> --recent` (read-only).',
    [
      ['--errors', 'show only error lines'],
      ['--source <list>', 'comma-separated source types'],
    ],
    (app, options) =>
      createFromOptions(options).logs(requireArgument(app), {
        errorsOnly: options.errors,
        sources: splitList(options.source),
      })
  );

  add(cf, 'services', 'List service instances with plan, operation and binding counts.', [], () =>
    createFromOptions({}).services()
  );

  add(
    cf,
    'service <name>',
    'Show one service instance with bound apps and keys.',
    [],
    (name, options) => createFromOptions(options).service(requireArgument(name))
  );

  add(
    cf,
    'service-keys <name>',
    'List service key names (never values) and key age.',
    [],
    (name, options) => createFromOptions(options).serviceKeys(requireArgument(name))
  );

  add(cf, 'routes', 'List routes, destinations and stopped-app mappings.', [], () =>
    createFromOptions({}).routes()
  );

  add(cf, 'tasks <app>', 'Show app tasks and failed deployer results.', [], (app, options) =>
    createFromOptions(options).tasks(requireArgument(app))
  );

  add(cf, 'builds <app>', 'Show staging builds and the latest build error.', [], (app, options) =>
    createFromOptions(options).builds(requireArgument(app))
  );

  add(cf, 'droplets <app>', 'Compare droplet stack and buildpack changes.', [], (app, options) =>
    createFromOptions(options).droplets(requireArgument(app))
  );

  add(cf, 'packages <app>', 'Show package upload states.', [], (app, options) =>
    createFromOptions(options).packages(requireArgument(app))
  );

  add(
    cf,
    'revisions <app>',
    'Show revision history and the deployed revision.',
    [],
    (app, options) => createFromOptions(options).revisions(requireArgument(app))
  );

  add(cf, 'sidecars <app>', 'Show sidecar memory and process types.', [], (app, options) =>
    createFromOptions(options).sidecars(requireArgument(app))
  );

  add(
    cf,
    'manifest <app>',
    'Export the app manifest with secret values redacted.',
    [],
    (app, options) => createFromOptions(options).manifest(requireArgument(app))
  );

  add(
    cf,
    'health-check <app>',
    'Show process, http and readiness health checks.',
    [],
    (app, options) => createFromOptions(options).healthCheck(requireArgument(app))
  );

  add(cf, 'stacks', 'List platform stacks and deprecated entries.', [], () =>
    createFromOptions({}).stacks()
  );

  add(
    cf,
    'buildpacks [app]',
    'List buildpacks and check app-pinned buildpacks.',
    [],
    (app, options) => createFromOptions(options).buildpacks(app)
  );

  add(cf, 'security-groups', 'List running/staging security groups and rule counts.', [], () =>
    createFromOptions({}).securityGroups()
  );

  add(cf, 'quota', 'Show space/org quota, usage and blue-green headroom.', [], () =>
    createFromOptions({}).quota()
  );

  add(
    cf,
    'marketplace [offering]',
    'List marketplace offerings or check one offering.',
    [],
    (offering, options) => createFromOptions(options).marketplace(offering)
  );

  add(
    cf,
    'get <path>',
    'Run one allow-listed GET and print redacted JSON.',
    [],
    (requestPath, options) => createFromOptions(options).get(requireArgument(requestPath))
  );

  add(
    cf,
    'timeline <app>',
    'Merge audit events, builds, droplets, tasks, process starts and logs by time.',
    [['--since <window>', '6h, 24h or 7d', '24h']],
    (app, options) =>
      createFromOptions(options).timeline(requireArgument(app), {
        sinceHours: parseSince(options.since),
      })
  );
}

/** Registers the top-level `doctor` command. */
export function registerDoctorCommand(program: Command): void {
  add(
    program,
    'doctor <app>',
    'One-shot root-cause report: app, logs, events, timeline and memory.',
    [['--since <window>', '6h, 24h or 7d', '24h']],
    (app, options) =>
      createFromOptions(options).doctor(requireArgument(app), {
        sinceHours: parseSince(options.since),
      })
  );
}

type Handler = (argument: string | undefined, options: InspectOptions) => Promise<Report<unknown>>;

function add(
  cf: Command,
  signature: string,
  description: string,
  extraOptions: Array<[string, string, string?]>,
  handler: Handler
): void {
  const command = cf.command(signature).description(description);
  command
    .option('--format <format>', 'text, json, markdown, sarif or llm', 'text')
    .option('--fail-on <threshold>', 'fail or warn', 'fail')
    .option('--output <file>', 'write the report to a file')
    .option('--from <dir>', 'replay a recorded CF bundle')
    .option('--space <name>', 'space name to disambiguate')
    .option('--env <env>', 'dev, qa or prod', 'dev');

  for (const [flags, text, defaultValue] of extraOptions) {
    if (defaultValue === undefined) {
      command.option(flags, text);
    } else {
      command.option(flags, text, defaultValue);
    }
  }

  command.action(async (...args: unknown[]) => {
    const options = (args.find(isInspectOptions) ?? {}) as InspectOptions;
    const argument = typeof args[0] === 'string' ? args[0] : undefined;

    try {
      const report = await handler(argument, options);
      emit(render(report, options.format), options.output);

      if (report.summary.fail > 0 || (options.failOn === 'warn' && report.summary.warn > 0)) {
        process.exitCode = 1;
      }
    } catch (error) {
      const message = error instanceof CfApiError ? friendlyCfError(error) : errorMessage(error);
      process.stderr.write(`btp-health-check: ${redactText(message)}\n`);
      process.exitCode = 2;
    }
  });
}

function render(report: Report<unknown>, format: string | undefined): string {
  const selected = format ?? 'text';

  if (!['text', 'json', 'markdown', 'sarif', 'llm'].includes(selected)) {
    throw new Error(`Unknown format "${selected}". Use text, json, markdown, sarif or llm.`);
  }

  if (selected === 'text') {
    return renderInspectText(report);
  }

  if (selected === 'sarif') {
    return renderSarif(report);
  }

  if (selected === 'llm') {
    return renderLlm(report);
  }

  return renderReport(report, selected as ReportFormat);
}

function createFromOptions(options: InspectOptions): ReturnType<typeof createCfInspector> {
  return createCfInspector({
    from: options.from,
    space: options.space,
    env: parseEnvironment(options.env),
    onWarning: (message) =>
      process.stderr.write(`btp-health-check: warning: ${redactText(message)}\n`),
  });
}

function emit(text: string, output: string | undefined): void {
  if (output) {
    writeFileSync(output, text);
  } else {
    process.stdout.write(text);
  }
}

function parseEnvironment(value: string | undefined): CfEnvironment {
  if (value === 'dev' || value === 'qa' || value === 'prod' || value === undefined) {
    return value ?? 'dev';
  }

  throw new Error(`Unknown environment "${value}". Use dev, qa or prod.`);
}

function splitList(value: string | string[] | undefined): string[] | undefined {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => splitList(entry) ?? []);
  }

  return value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function numberOr(value: string | undefined, fallback: number): number {
  const parsed = value ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function isInspectOptions(value: unknown): boolean {
  return (
    isRecord(value) &&
    ('format' in value || 'output' in value || 'failOn' in value || 'from' in value)
  );
}

function requireArgument(value: string | undefined): string {
  if (!value) {
    throw new Error('A command argument is required.');
  }

  return value;
}

function parseSince(value: string | undefined): number {
  if (value === undefined) {
    return 24;
  }

  const match = value.match(/^(\d+)([hd])$/i);

  if (!match?.[1] || !match[2]) {
    throw new Error(`Unknown time window "${value}". Use 6h, 24h or 7d.`);
  }

  return Number(match[1]) * (match[2].toLowerCase() === 'd' ? 24 : 1);
}
