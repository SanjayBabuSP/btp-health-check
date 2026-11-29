import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { nodeEolInfo } from '../cf/node-eol';
import { isRecord } from '../utils';

/** One local check and its findings. */
export interface LocalFinding {
  id: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  title: string;
  cause?: string;
  fix?: string;
  evidence?: Record<string, unknown>;
}

export interface LocalCheck {
  name: string;
  status: 'pass' | 'warn' | 'fail';
  findings: LocalFinding[];
}

interface XsSecurity {
  scopes: string[];
  roleScopes: string[];
}

interface MtaResource {
  name: string;
  type: string;
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'dist-test', 'coverage', '.git', '_out']);
const NON_SERVICE_REQUIRES = new Set([
  'auth',
  'i18n',
  'log',
  'mta',
  'odata',
  'query',
  'server',
  'telemetry',
  'toggles',
]);

/** Runs credential-free XS, MTA and Node.js checks over a project root. */
export function runLocalChecks(root: string, options: { now?: Date } = {}): LocalCheck[] {
  const checks: LocalCheck[] = [];
  checks.push(checkXsSecurityRoles(root));
  checks.push(checkXsAppDestinations(root));
  checks.push(checkXsAppAuth(root));
  checks.push(checkMtaCdsRequires(root));
  checks.push(checkNodeEngine(root, options.now));

  return checks;
}

function checkXsSecurityRoles(root: string): LocalCheck {
  const id = 'local.xs-security-roles';
  const file = path.join(root, 'xs-security.json');
  const security = readXsSecurity(file);

  if (!security) {
    return {
      name: 'xs-security-roles',
      status: 'pass',
      findings: [
        {
          id,
          status: 'info',
          title: 'No xs-security.json',
          cause: 'No xs-security.json was found; scope checks were skipped.',
        },
      ],
    };
  }

  const used = new Set(scanCdsScopes(root));
  const declared = new Set(security.scopes);
  const missing = [...used].filter((scope) => !declared.has(scope)).sort();
  const unused = [...declared].filter((scope) => !used.has(scope)).sort();
  const findings: LocalFinding[] = [];

  if (missing.length > 0) {
    findings.push({
      id,
      status: 'fail',
      title: 'CDS scopes missing from xs-security.json',
      cause: `Scope(s) used in CDS but not declared: ${missing.join(', ')}.`,
      fix: 'Add the scopes to xs-security.json and grant them through role templates.',
      evidence: { missing, declared: [...declared].sort() },
    });
  }

  if (unused.length > 0) {
    findings.push({
      id,
      status: 'info',
      title: 'Unused scopes',
      cause: `Scope(s) declared but not found in CDS annotations: ${unused.join(', ')}.`,
      evidence: { unused },
    });
  }

  if (findings.length === 0) {
    findings.push({
      id,
      status: 'pass',
      title: 'CDS scopes match xs-security.json',
      cause: `${used.size} scope(s) are declared.`,
    });
  }

  return { name: 'xs-security-roles', status: statusOf(findings), findings };
}

function checkXsAppDestinations(root: string): LocalCheck {
  const id = 'local.xs-app-destinations';
  const routes = readXsAppRoutes(root);
  const destinations = routes.flatMap((route) => route.destinations);
  const declared = new Set(readMtaDestinations(path.join(root, 'mta.yaml')));
  const missing = [...new Set(destinations)].filter((name) => !declared.has(name)).sort();

  if (routes.length === 0) {
    return {
      name: 'xs-app-destinations',
      status: 'pass',
      findings: [
        {
          id,
          status: 'info',
          title: 'No xs-app.json routes',
          cause: 'No app router routes were found.',
        },
      ],
    };
  }

  if (missing.length > 0) {
    return {
      name: 'xs-app-destinations',
      status: 'fail',
      findings: [
        {
          id,
          status: 'fail',
          title: 'Route destinations missing from mta.yaml',
          cause: `Route destination(s) not declared in the MTA destination content: ${missing.join(', ')}.`,
          fix: 'Declare each destination in the MTA destination resource or fix the xs-app.json route.',
          evidence: { missing, declared: [...declared].sort() },
        },
      ],
    };
  }

  return {
    name: 'xs-app-destinations',
    status: 'pass',
    findings: [
      {
        id,
        status: 'pass',
        title: 'Route destinations are declared',
        cause: `${destinations.length} destination route(s) matched mta.yaml.`,
      },
    ],
  };
}

function checkXsAppAuth(root: string): LocalCheck {
  const id = 'local.xs-app-auth';
  const routes = readXsAppRoutes(root);
  const findings: LocalFinding[] = [];

  for (const route of routes) {
    const writeMethod = (route.methods ?? []).some((method) =>
      /POST|PUT|PATCH|DELETE/i.test(method)
    );

    if (route.authenticationType === 'none' && !/health|public|login/i.test(route.source)) {
      findings.push({
        id,
        status: 'warn',
        title: 'Unauthenticated app-router route',
        cause: `Route ${route.source} uses authenticationType "none".`,
        fix: 'Require authentication for non-public routes.',
        evidence: { source: route.source },
      });
    }

    if (writeMethod && route.csrfProtection !== true && !/health|public/i.test(route.source)) {
      findings.push({
        id,
        status: 'info',
        title: 'Missing CSRF protection on a write route',
        cause: `Route ${route.source} handles write methods without csrfProtection: true.`,
        fix: 'Enable CSRF protection for browser write routes.',
        evidence: { source: route.source, methods: route.methods },
      });
    }
  }

  if (findings.length === 0) {
    findings.push({
      id,
      status: 'pass',
      title: 'App-router authentication looks safe',
      cause: 'No unauthenticated non-public routes or missing CSRF protection were found.',
    });
  }

  return { name: 'xs-app-auth', status: statusOf(findings), findings };
}

function checkMtaCdsRequires(root: string): LocalCheck {
  const id = 'local.mta-cds-requires';
  const resources = readMtaResourcesTyped(path.join(root, 'mta.yaml'));
  const requires = readCdsRequires(path.join(root, 'package.json')).filter(
    (name) => !NON_SERVICE_REQUIRES.has(name)
  );
  const findings: LocalFinding[] = [];
  const byName = new Map(resources.map((resource) => [resource.name, resource]));

  for (const name of requires) {
    const resource = byName.get(name);

    if (!resource) {
      findings.push({
        id,
        status: 'warn',
        title: `cds.requires "${name}" has no MTA resource`,
        cause: `The project requires "${name}" but no matching resource is declared in mta.yaml.`,
        fix: 'Add the resource to mta.yaml or remove the stale requirement.',
        evidence: { requires, resources },
      });
      continue;
    }

    if (!typeMatches(name, resource.type)) {
      findings.push({
        id,
        status: 'warn',
        title: `Resource type mismatch for "${name}"`,
        cause: `The MTA resource type "${resource.type}" does not look like the expected binding for "${name}".`,
        fix: 'Use the matching managed-service type or align the cds.requires key.',
        evidence: { name, type: resource.type },
      });
    }
  }

  if (findings.length === 0) {
    findings.push({
      id,
      status: 'pass',
      title: 'MTA resources match cds.requires',
      cause: 'Every service requirement has a plausible MTA resource.',
    });
  }

  return { name: 'mta-cds-requires', status: statusOf(findings), findings };
}

function checkNodeEngine(root: string, now = new Date()): LocalCheck {
  const id = 'local.node-engine';
  const file = path.join(root, 'package.json');

  if (!existsSync(file)) {
    return {
      name: 'node-engine',
      status: 'pass',
      findings: [
        { id, status: 'info', title: 'No package.json', cause: 'Node engine check skipped.' },
      ],
    };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {
      name: 'node-engine',
      status: 'pass',
      findings: [
        { id, status: 'info', title: 'Invalid package.json', cause: 'Engine check skipped.' },
      ],
    };
  }

  const engines = isRecord(parsed) && isRecord(parsed.engines) ? parsed.engines : undefined;
  const range = engines && typeof engines.node === 'string' ? engines.node : undefined;

  if (!range) {
    return {
      name: 'node-engine',
      status: 'pass',
      findings: [
        { id, status: 'info', title: 'No Node engine range', cause: 'engines.node is not set.' },
      ],
    };
  }

  const majors = allowedMajors(range);
  const eol = majors
    .map((major) => ({ major, info: nodeEolInfo(major, now) }))
    .filter((entry) => entry.info.status === 'eol');
  const near = majors
    .map((major) => ({ major, info: nodeEolInfo(major, now) }))
    .filter((entry) => entry.info.status === 'near-eol');

  if (eol.length > 0) {
    return {
      name: 'node-engine',
      status: 'warn',
      findings: [
        {
          id,
          status: 'warn',
          title: 'Node engine range allows an end-of-life major',
          cause: `engines.node "${range}" allows Node.js ${eol.map((entry) => entry.major).join(', ')}.`,
          fix: 'Raise the engine lower bound to a supported Node.js major.',
          evidence: { range, majors, eol: eol.map((entry) => entry.major) },
        },
      ],
    };
  }

  if (near.length > 0) {
    return {
      name: 'node-engine',
      status: 'warn',
      findings: [
        {
          id,
          status: 'warn',
          title: 'Node engine range is near end of life',
          cause: `engines.node "${range}" allows Node.js ${near.map((entry) => entry.major).join(', ')}.`,
          fix: 'Plan the Node.js upgrade before the end-of-life date.',
          evidence: { range, majors, nearEol: near.map((entry) => entry.major) },
        },
      ],
    };
  }

  return {
    name: 'node-engine',
    status: 'pass',
    findings: [
      {
        id,
        status: 'pass',
        title: 'Node engine range is supported',
        cause: `engines.node "${range}" does not allow a known EOL major.`,
        evidence: { range, majors },
      },
    ],
  };
}

function readXsSecurity(file: string): XsSecurity | undefined {
  if (!existsSync(file)) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }

  if (!isRecord(parsed)) {
    return undefined;
  }

  const scopes = Array.isArray(parsed.scopes)
    ? parsed.scopes
        .filter(isRecord)
        .map((scope) => (typeof scope.name === 'string' ? scope.name : undefined))
        .filter((name): name is string => Boolean(name))
    : [];
  const roleScopes: string[] = [];

  if (Array.isArray(parsed['role-templates'])) {
    for (const template of parsed['role-templates'].filter(isRecord)) {
      if (!Array.isArray(template['scope-references'])) {
        continue;
      }

      for (const scope of template['scope-references']) {
        if (typeof scope === 'string') {
          roleScopes.push(scope);
        }
      }
    }
  }

  return { scopes, roleScopes };
}

function scanCdsScopes(root: string): string[] {
  const scopes: string[] = [];

  for (const file of walk(root)
    .filter((entry) => entry.endsWith('.cds'))
    .slice(0, 500)) {
    const text = readFileSync(file, 'utf8');

    for (const match of text.matchAll(/@requires\s*:\s*(\[[^\]]*\]|['"][^'"]+['"])/g)) {
      const value = match[1] ?? '';

      for (const quoted of value.matchAll(/['"]([^'"]+)['"]/g)) {
        if (quoted[1]) {
          scopes.push(quoted[1]);
        }
      }
    }
  }

  return [...new Set(scopes)];
}

interface XsAppRoute {
  source: string;
  authenticationType?: string;
  csrfProtection?: boolean;
  methods?: string[];
  destinations: string[];
}

function readXsAppRoutes(root: string): XsAppRoute[] {
  const files = walk(root).filter((file) => path.basename(file) === 'xs-app.json');
  const routes: XsAppRoute[] = [];

  for (const file of files) {
    let parsed: unknown;

    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.routes)) {
      continue;
    }

    for (const route of parsed.routes.filter(isRecord)) {
      const destination = route.destination;
      const names = Array.isArray(destination)
        ? destination
            .map((entry) =>
              isRecord(entry) && typeof entry.name === 'string' ? entry.name : undefined
            )
            .filter((name): name is string => Boolean(name))
        : isRecord(destination) && typeof destination.name === 'string'
          ? [destination.name]
          : typeof destination === 'string'
            ? [destination]
            : [];

      routes.push({
        source: typeof route.source === 'string' ? route.source : '(unknown)',
        authenticationType:
          typeof route.authenticationType === 'string' ? route.authenticationType : undefined,
        csrfProtection: route.csrfProtection === true,
        methods: Array.isArray(route.methods) ? route.methods.map(String) : undefined,
        destinations: names,
      });
    }
  }

  return routes;
}

function readMtaDestinations(file: string): string[] {
  if (!existsSync(file)) {
    return [];
  }

  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const names: string[] = [];
  let inDestinations = false;
  let indent = 0;

  for (const line of lines) {
    const start = line.match(/^(\s*)destinations:\s*$/);

    if (start) {
      inDestinations = true;
      indent = start[1]?.length ?? 0;
      continue;
    }

    if (!inDestinations) {
      continue;
    }

    const currentIndent = line.match(/^(\s*)/)?.[1]?.length ?? 0;

    if (line.trim() && currentIndent <= indent && !/^\s*-/.test(line)) {
      inDestinations = false;
      continue;
    }

    const name = line.match(/^\s*-\s*(?:Name|name):\s*["']?([^"'\s#]+)/);

    if (name?.[1]) {
      names.push(name[1]);
    }
  }

  return [...new Set(names)];
}

function readMtaResourcesTyped(file: string): MtaResource[] {
  if (!existsSync(file)) {
    return [];
  }

  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const resources: MtaResource[] = [];
  let inResources = false;
  let currentName: string | undefined;
  let currentType: string | undefined;

  const flush = (): void => {
    if (currentName && currentType) {
      resources.push({ name: currentName, type: currentType });
    }

    currentName = undefined;
    currentType = undefined;
  };

  for (const line of lines) {
    if (/^resources:\s*$/.test(line)) {
      inResources = true;
      continue;
    }

    if (inResources && /^\S/.test(line)) {
      flush();
      inResources = false;
      continue;
    }

    if (!inResources) {
      continue;
    }

    const name = line.match(/^\s*-\s*name:\s*["']?([^"'\s#]+)/);

    if (name?.[1]) {
      flush();
      currentName = name[1];
      continue;
    }

    const type = line.match(/^\s+type:\s*["']?([^"'\s#]+)/);

    if (type?.[1]) {
      currentType = type[1];
    }
  }

  flush();
  return resources;
}

function readCdsRequires(file: string): string[] {
  if (!existsSync(file)) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    if (!isRecord(parsed) || !isRecord(parsed.cds) || !isRecord(parsed.cds.requires)) {
      return [];
    }

    return Object.keys(parsed.cds.requires);
  } catch {
    return [];
  }
}

function typeMatches(name: string, type: string): boolean {
  if (/managed-service|service-instance|user-provided|existing-service/i.test(type)) {
    return true;
  }

  if (/^(?:db|hana)$/i.test(name)) {
    return /hdi|hana|service-instance|managed-service/i.test(type);
  }

  if (/^(?:auth|uaa|xsuaa)$/i.test(name)) {
    return /uaa|xsuaa|service-instance|managed-service/i.test(type);
  }

  if (/destination/i.test(name)) {
    return /destination/i.test(type);
  }

  if (/connectivity/i.test(name)) {
    return /connectivity/i.test(type);
  }

  return true;
}

function allowedMajors(range: string): number[] {
  const majors = new Set<number>();

  for (const match of range.matchAll(/(\d{1,2})(?:\.\d+)?/g)) {
    const major = Number(match[1]);

    if (major >= 4 && major <= 99) {
      majors.add(major);
    }
  }

  const lower = range.match(/(?:>=|>|\^|~)?\s*(\d{1,2})/);

  if (lower?.[1]) {
    const major = Number(lower[1]);

    if (major >= 4 && major <= 99) {
      majors.add(major);
    }
  }

  return [...majors].sort((left, right) => left - right);
}

function statusOf(findings: LocalFinding[]): 'pass' | 'warn' | 'fail' {
  if (findings.some((finding) => finding.status === 'fail')) {
    return 'fail';
  }

  return findings.some((finding) => finding.status === 'warn') ? 'warn' : 'pass';
}

function walk(root: string): string[] {
  const files: string[] = [];

  const visit = (dir: string): void => {
    let entries;

    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) {
          visit(path.join(dir, entry.name));
        }
      } else if (entry.isFile()) {
        files.push(path.join(dir, entry.name));
      }
    }
  };

  try {
    if (!statSync(root).isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }

  visit(root);
  return files.sort();
}

export { statusOf };
