import type { Report } from '../../report/types';
import { isRecord } from '../../utils';

type Row = Record<string, unknown>;

/** Renders an inspector report in a `cf`-like terminal layout. */
export function renderInspectText(report: Report): string {
  const lines = [
    `BTP health check — ${report.command}${report.subject ? ` ${report.subject}` : ''}`,
    `Status: ${report.status.toUpperCase()}`,
    targetLine(report),
    '',
  ].filter((line): line is string => line !== undefined);

  for (const warning of report.warnings) {
    lines.push(`Warning: ${warning}`);
  }

  if (report.warnings.length > 0) {
    lines.push('');
  }

  lines.push(...renderData(report.command, report.data));

  for (const finding of report.findings) {
    lines.push(`[${finding.status}] ${finding.id} — ${finding.title}`);

    if (finding.cause) {
      lines.push(`  ${finding.cause}`);
    }

    if (finding.fix) {
      lines.push(`  Fix: ${finding.fix}`);
    }

    if (finding.requires) {
      lines.push(`  Requires: ${finding.requires}`);
    }
  }

  lines.push(
    '',
    `Summary: ${report.summary.fail} fail, ${report.summary.warn} warn, ` +
      `${report.summary.info} info, ${report.summary.pass} pass, ${report.summary.skip} skip`
  );

  return `${lines.join('\n')}\n`;
}

function renderData(command: string, data: unknown): string[] {
  if (data === undefined) {
    return [];
  }

  if (command === 'cf app' && isRecord(data)) {
    return renderApp(data);
  }

  if (command === 'cf env' && isRecord(data)) {
    return renderEnv(data);
  }

  if (command === 'cf target' && isRecord(data)) {
    return renderKeyValues(data);
  }

  if (command === 'cf whoami' && isRecord(data)) {
    return renderWhoami(data);
  }

  if (command === 'cf quota' && isRecord(data)) {
    return renderQuota(data);
  }

  if (command === 'cf service' && isRecord(data)) {
    return renderService(data);
  }

  if (command === 'cf service-keys' && isRecord(data)) {
    return renderServiceKeys(data);
  }

  if (command === 'cf manifest' && isRecord(data)) {
    return ['Manifest (redacted):', '', String(data.manifest ?? ''), ''];
  }

  if (command === 'cf get') {
    return ['Result (redacted):', '', JSON.stringify(data, null, 2), ''];
  }

  if (command === 'cf timeline' && isRecord(data) && Array.isArray(data.entries)) {
    return renderRows('cf timeline', data.entries.filter(isRecord));
  }

  if (command === 'doctor' && isRecord(data)) {
    return renderDoctor(data);
  }

  if (Array.isArray(data)) {
    return renderRows(command, data.filter(isRecord));
  }

  if (isRecord(data)) {
    return renderKeyValues(data);
  }

  return [String(data), ''];
}

function renderApp(app: Row): string[] {
  const lines = [
    `App: ${String(app.name ?? 'unknown')}`,
    `State: ${String(app.state ?? 'UNKNOWN')}`,
    '',
    'Processes:',
  ];
  const processes = Array.isArray(app.processes) ? app.processes.filter(isRecord) : [];
  lines.push(
    ...table(processes, [
      ['type', 'type'],
      ['instances', 'instances'],
      ['memory', 'memoryInMb'],
      ['disk', 'diskInMb'],
      ['health', 'healthCheck.type'],
    ])
  );
  const stats = isRecord(app.stats)
    ? Object.values(app.stats)
        .flatMap((value) => (Array.isArray(value) ? value : []))
        .filter(isRecord)
    : [];

  if (stats.length > 0) {
    lines.push('', 'Instances:');
    lines.push(
      ...table(stats, [
        ['type', 'processType'],
        ['index', 'index'],
        ['state', 'state'],
        ['cpu %', 'cpuPercent'],
        ['cpu entitlement', 'cpuEntitlementPercent'],
        ['memory', 'memBytes'],
        ['memory quota', 'memQuotaBytes'],
        ['disk', 'diskBytes'],
        ['disk quota', 'diskQuotaBytes'],
        ['uptime s', 'uptimeSeconds'],
        ['log rate', 'logRateBytesPerSecond'],
        ['log rate limit', 'logRateLimitBytesPerSecond'],
        ['host', 'host'],
        ['details', 'details'],
      ])
    );
  }

  const routes = Array.isArray(app.routes)
    ? app.routes.map((route) => (isRecord(route) ? String(route.url ?? route.path ?? '') : ''))
    : [];
  lines.push('', `Routes: ${routes.filter(Boolean).join(', ') || 'none'}`);
  lines.push(`SSH enabled: ${app.sshEnabled === true ? 'true' : 'false'}`);

  if (isRecord(app.droplet)) {
    lines.push(
      `Droplet stack: ${String(app.droplet.stack ?? 'unknown')}`,
      `Buildpacks: ${
        (Array.isArray(app.droplet.buildpacks) ? app.droplet.buildpacks : [])
          .map((entry) => (isRecord(entry) ? String(entry.name ?? '') : ''))
          .filter(Boolean)
          .join(', ') || 'none'
      }`
    );
  }

  lines.push('');
  return lines;
}

function renderEnv(env: Row): string[] {
  const lines = [`App: ${String(env.app ?? 'unknown')}`, '', 'Environment variables:'];
  const variables = isRecord(env.environment) ? env.environment : {};
  lines.push(
    ...table(
      Object.entries(variables).map(([name, value]) => ({ name, value })),
      [
        ['name', 'name'],
        ['value', 'value'],
      ]
    )
  );
  const labels = Array.isArray(env.vcapServices) ? env.vcapServices.map(String) : [];
  lines.push('', `VCAP_SERVICES labels: ${labels.join(', ') || 'none'}`);
  lines.push(`NODE_ENV: ${String(env.nodeEnv ?? 'not set')}`);
  lines.push(`NODE_OPTIONS: ${String(env.nodeOptions ?? 'not set')}`, '');
  return lines;
}

function renderWhoami(value: Row): string[] {
  const lines = [`User: ${String(value.user ?? 'unknown')}`, '', 'Roles:'];
  const roles = Array.isArray(value.roles) ? value.roles.filter(isRecord) : [];
  lines.push(
    ...table(roles, [
      ['type', 'type'],
      ['organization', 'organization'],
      ['space', 'space'],
    ])
  );
  lines.push('');
  return lines;
}

function renderQuota(quota: Row): string[] {
  const space = isRecord(quota.space) ? quota.space : {};
  const org = isRecord(quota.org) ? quota.org : {};
  const usage = isRecord(quota.orgUsage) ? quota.orgUsage : {};
  const lines = [
    'Space quota:',
    `  name: ${String(space.name ?? 'none')}`,
    `  memory: ${String(quota.appsMemoryUsedMb ?? 0)} / ${String(space.totalMemoryMb ?? 'unlimited')} MB`,
    `  largest app: ${String(quota.largestAppMemoryMb ?? 0)} MB`,
    '',
    'Organization quota:',
    `  memory: ${String(usage.memoryInMb ?? 'unknown')} / ${String(org.totalMemoryMb ?? 'unlimited')} MB`,
    `  started instances: ${String(usage.startedInstances ?? 'unknown')}`,
    '',
  ];
  return lines;
}

function renderService(service: Row): string[] {
  const lines = [
    `Service: ${String(service.name ?? 'unknown')}`,
    `Plan: ${String(service.planName ?? 'unknown')}${service.offeringName ? ` (${String(service.offeringName)})` : ''}`,
    `Last operation: ${String((isRecord(service.lastOperation) && service.lastOperation.state) || 'unknown')}`,
    `Bound apps: ${(Array.isArray(service.boundAppNames) ? service.boundAppNames : []).join(', ') || 'none'}`,
    `Service keys: ${(Array.isArray(service.serviceKeyNames) ? service.serviceKeyNames : []).join(', ') || 'none'}`,
    '',
  ];
  return lines;
}

function renderDoctor(data: Row): string[] {
  const candidates = Array.isArray(data.rootCauseCandidates)
    ? data.rootCauseCandidates.filter(isRecord)
    : [];
  const timeline = Array.isArray(data.timeline) ? data.timeline.filter(isRecord) : [];
  const lines = ['Root-cause candidates:'];

  lines.push(
    ...table(candidates, [
      ['score', 'score'],
      ['confidence', 'confidence'],
      ['id', 'id'],
      ['title', 'title'],
    ])
  );

  if (timeline.length > 0) {
    lines.push('', 'Timeline:');
    lines.push(
      ...table(timeline, [
        ['at', 'at'],
        ['source', 'source'],
        ['kind', 'kind'],
        ['summary', 'summary'],
      ])
    );
  }

  const memory = isRecord(data.memory) ? data.memory : undefined;

  if (memory && isRecord(memory.verdict)) {
    lines.push('', `Memory verdict: ${String(memory.verdict.summary ?? 'unknown')}`);
  }

  lines.push('');
  return lines;
}

function renderServiceKeys(service: Row): string[] {
  const keys = Array.isArray(service.serviceKeyNames) ? service.serviceKeyNames.map(String) : [];
  return [
    `Service keys for ${String(service.name ?? 'unknown')}:`,
    ...(keys.length > 0 ? keys.map((key) => `- ${key}`) : ['(none)']),
    '',
  ];
}

function renderKeyValues(value: Row): string[] {
  const lines: string[] = [];

  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined) {
      continue;
    }

    if (Array.isArray(entry)) {
      lines.push(`${key}: ${entry.map((item) => formatCell(item)).join(', ')}`);
    } else if (isRecord(entry)) {
      lines.push(`${key}:`);
      lines.push(...renderKeyValues(entry).map((line) => `  ${line}`));
    } else {
      lines.push(`${key}: ${formatCell(entry)}`);
    }
  }

  lines.push('');
  return lines;
}

function renderRows(command: string, rows: Row[]): string[] {
  const columns = columnsFor(command);
  const lines: string[] = [];

  if (columns) {
    lines.push(...table(rows, columns));
  } else {
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter(
      (key) => !isNested(rowValue(rows[0], key))
    );
    lines.push(
      ...table(
        rows,
        keys.map((key) => [key, key])
      )
    );
  }

  lines.push('');
  return lines;
}

function columnsFor(command: string): Array<[string, string]> | undefined {
  switch (command) {
    case 'cf apps':
      return [
        ['name', 'name'],
        ['state', 'state'],
        ['instances', 'instances'],
        ['memory', 'memoryInMb'],
        ['disk', 'diskInMb'],
        ['routes', 'routes'],
      ];
    case 'cf services':
      return [
        ['name', 'name'],
        ['plan', 'planName'],
        ['apps', 'boundApps'],
        ['keys', 'keyCount'],
        ['last operation', 'lastOperation.state'],
      ];
    case 'cf routes':
      return [
        ['url', 'url'],
        ['destinations', 'destinationCount'],
        ['apps', 'destinations.appName'],
      ];
    case 'cf tasks':
      return [
        ['name', 'name'],
        ['state', 'state'],
        ['memory', 'memoryInMb'],
        ['created', 'createdAt'],
        ['failure', 'failureReason'],
      ];
    case 'cf builds':
      return [
        ['state', 'state'],
        ['created', 'createdAt'],
        ['lifecycle', 'lifecycle'],
        ['error', 'error'],
        ['guid', 'guid'],
      ];
    case 'cf droplets':
      return [
        ['guid', 'guid'],
        ['stack', 'stack'],
        ['created', 'createdAt'],
        ['buildpacks', 'buildpacks.name'],
      ];
    case 'cf packages':
      return [
        ['guid', 'guid'],
        ['state', 'state'],
        ['type', 'type'],
        ['created', 'createdAt'],
      ];
    case 'cf revisions':
      return [
        ['version', 'version'],
        ['deployed', 'deployed'],
        ['description', 'description'],
        ['created', 'createdAt'],
      ];
    case 'cf sidecars':
      return [
        ['name', 'name'],
        ['memory', 'memoryInMb'],
        ['processes', 'processTypes'],
      ];
    case 'cf events':
      return [
        ['created', 'createdAt'],
        ['type', 'type'],
        ['actor', 'actor'],
      ];
    case 'cf logs':
      return [
        ['timestamp', 'timestamp'],
        ['source', 'sourceType'],
        ['instance', 'sourceInstance'],
        ['stream', 'stream'],
        ['message', 'message'],
      ];
    case 'cf marketplace':
      return [
        ['offering', 'name'],
        ['plans', 'plans.name'],
        ['description', 'description'],
      ];
    case 'cf stacks':
      return [
        ['name', 'name'],
        ['description', 'description'],
      ];
    case 'cf buildpacks':
      return [
        ['name', 'name'],
        ['filename', 'filename'],
        ['enabled', 'enabled'],
        ['locked', 'locked'],
      ];
    case 'cf security-groups':
      return [
        ['name', 'name'],
        ['running', 'running'],
        ['staging', 'staging'],
        ['rules', 'rulesCount'],
      ];
    case 'cf timeline':
      return [
        ['at', 'at'],
        ['source', 'source'],
        ['kind', 'kind'],
        ['summary', 'summary'],
      ];
    case 'cf health-check':
      return [
        ['process', 'type'],
        ['health check', 'healthCheck.type'],
        ['endpoint', 'healthCheck.endpoint'],
        ['readiness', 'readinessHealthCheck.type'],
      ];
    default:
      return undefined;
  }
}

function table(rows: Row[], columns: Array<[string, string]>): string[] {
  if (rows.length === 0) {
    return ['(none)'];
  }

  const values = rows.map((row) => columns.map(([, path]) => formatCell(readPath(row, path))));
  const widths = columns.map(([header], index) =>
    Math.max(header.length, ...values.map((row) => String(row[index] ?? '').length))
  );
  const format = (cells: string[]): string =>
    cells
      .map((cell, index) => cell.padEnd(widths[index] ?? cell.length))
      .join('  ')
      .trimEnd();
  const lines = [
    format(columns.map(([header]) => header)),
    format(widths.map((width) => '-'.repeat(width))),
  ];

  for (const row of values) {
    lines.push(format(row));
  }

  return lines;
}

function readPath(value: unknown, path: string): unknown {
  let current = value;

  for (const segment of path.split('.')) {
    if (!isRecord(current)) {
      return undefined;
    }

    current = current[segment];
  }

  return current;
}

function rowValue(row: Row | undefined, key: string): unknown {
  return row?.[key];
}

function isNested(value: unknown): boolean {
  return isRecord(value) || (Array.isArray(value) && value.some((entry) => isRecord(entry)));
}

function formatCell(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }

  if (Array.isArray(value)) {
    return value
      .map((entry) => formatCell(entry))
      .filter(Boolean)
      .join(',');
  }

  if (isRecord(value)) {
    return Object.entries(value)
      .map(([key, entry]) => `${key}=${formatCell(entry)}`)
      .join(',');
  }

  return String(value);
}

function targetLine(report: Report): string | undefined {
  const parts = [
    report.target?.apiUrl ? `API ${report.target.apiUrl}` : undefined,
    report.target?.org ? `org ${report.target.org}` : undefined,
    report.target?.space ? `space ${report.target.space}` : undefined,
    report.target?.user ? `user ${report.target.user}` : undefined,
  ].filter((entry): entry is string => entry !== undefined);

  return parts.length > 0 ? `Target: ${parts.join(' · ')}` : undefined;
}
