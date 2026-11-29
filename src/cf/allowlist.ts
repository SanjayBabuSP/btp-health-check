const GUID = '[A-Za-z0-9._-]+';
const WHITESPACE_OR_CONTROL = /[\s\p{Cc}]/u;

const ALLOWED_PATH_PATTERNS: readonly RegExp[] = [
  /^\/v3\/info$/,
  /^\/v3\/apps$/,
  new RegExp(`^/v3/apps/${GUID}$`),
  new RegExp(`^/v3/apps/${GUID}/(env|processes|routes|ssh_enabled|features)$`),
  new RegExp(`^/v3/apps/${GUID}/processes/${GUID}$`),
  new RegExp(`^/v3/apps/${GUID}/features/${GUID}$`),
  new RegExp(`^/v3/apps/${GUID}/droplets/current$`),
  new RegExp(`^/v3/apps/${GUID}/(droplets|packages|revisions|sidecars|tasks)$`),
  new RegExp(`^/v3/apps/${GUID}/revisions/deployed$`),
  new RegExp(`^/v3/apps/${GUID}/manifest$`),
  /^\/v3\/processes$/,
  new RegExp(`^/v3/processes/${GUID}/stats$`),
  /^\/v3\/audit_events$/,
  /^\/v3\/service_credential_bindings$/,
  new RegExp(`^/v3/service_credential_bindings/${GUID}/details$`),
  /^\/v3\/service_instances$/,
  new RegExp(`^/v3/service_instances/${GUID}$`),
  new RegExp(`^/v3/service_plans/${GUID}$`),
  /^\/v3\/spaces$/,
  new RegExp(`^/v3/spaces/${GUID}$`),
  /^\/v3\/organizations$/,
  new RegExp(`^/v3/organizations/${GUID}$`),
  new RegExp(`^/v3/organizations/${GUID}/usage_summary$`),
  /^\/v3\/space_quotas$/,
  new RegExp(`^/v3/space_quotas/${GUID}$`),
  /^\/v3\/organization_quotas$/,
  new RegExp(`^/v3/organization_quotas/${GUID}$`),
  /^\/v3\/routes$/,
  new RegExp(`^/v3/routes/${GUID}/destinations$`),
  /^\/v3\/domains$/,
  /^\/v3\/deployments$/,
  new RegExp(`^/v3/deployments/${GUID}$`),
  /^\/v3\/tasks$/,
  /^\/v3\/builds$/,
  /^\/v3\/stacks$/,
  /^\/v3\/buildpacks$/,
  /^\/v3\/roles$/,
  /^\/v3\/service_offerings$/,
  new RegExp(`^/v3/service_offerings/${GUID}$`),
  /^\/v3\/service_plans$/,
  new RegExp(`^/v3/spaces/${GUID}/(running|staging)_security_groups$`),
  /^\/v3\/environment_variable_groups\/(running|staging)$/,
];

/**
 * Normalizes a v3 path and rejects absolute URLs, traversal and non-v3 paths.
 * Only the returned path may be passed to `cf curl`.
 */
export function normalizeAllowedPath(candidate: string): string {
  if (
    typeof candidate !== 'string' ||
    !candidate.startsWith('/v3/') ||
    candidate.startsWith('//')
  ) {
    throw new Error(`Refusing to call a non-v3 path: ${String(candidate)}`);
  }

  const rawPath = candidate.split('?')[0] ?? '';
  let decodedPath: string;

  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    throw new Error(`Refusing to call a path with invalid encoding: ${candidate}`);
  }

  if (decodedPath.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw new Error(`Refusing to call a path with traversal segments: ${candidate}`);
  }

  const url = new URL(candidate, 'https://cf.invalid');
  const normalized = `${url.pathname}${url.search}`;

  if (url.host !== 'cf.invalid' || url.username || url.password) {
    throw new Error(`Refusing to call an absolute or credential-bearing URL: ${candidate}`);
  }

  if (!isAllowedPath(normalized)) {
    throw new Error(
      `The path ${normalized} is not in the read-only Cloud Foundry allow-list. ` +
        'Add it to src/cf/allowlist.ts only after verifying it is a GET endpoint.'
    );
  }

  return normalized;
}

/** True when a normalized path matches the GET-only allow-list. */
export function isAllowedPath(path: string): boolean {
  const pathname = path.split('?')[0] ?? '';
  return ALLOWED_PATH_PATTERNS.some((pattern) => pattern.test(pathname));
}

/** Returns a copy of the allow-list patterns for tests and documentation. */
export function allowedPathPatterns(): string[] {
  return ALLOWED_PATH_PATTERNS.map((pattern) => pattern.source);
}

/**
 * Rejects resource names that could be interpreted as CLI flags or that can
 * break argument parsing. CF app and space names never contain whitespace.
 */
export function assertValidResourceName(name: string, kind = 'resource name'): string {
  if (typeof name !== 'string' || name.length === 0) {
    throw new Error(`Refusing an empty ${kind}.`);
  }

  if (name.startsWith('-')) {
    throw new Error(`Refusing the ${kind} "${name}" because it starts with "-".`);
  }

  if (WHITESPACE_OR_CONTROL.test(name)) {
    throw new Error(
      `Refusing the ${kind} "${name}" because it contains whitespace or control characters.`
    );
  }

  return name;
}

/**
 * Enforces the non-`curl` CLI allow-list. Only `cf version`, allow-listed
 * `cf curl <path>` GETs and `cf logs <app> --recent` may run.
 */
export function assertAllowedCliArgs(args: readonly string[]): void {
  const [command, ...rest] = args;

  if (command === 'version' && rest.length === 0) {
    return;
  }

  if (command === 'curl' && rest.length === 1 && rest[0] !== undefined) {
    normalizeAllowedPath(rest[0]);
    return;
  }

  if (command === 'logs' && rest.length === 2 && rest[0] !== undefined && rest[1] === '--recent') {
    assertValidResourceName(rest[0], 'app name');
    return;
  }

  throw new Error(
    `Refusing to run "cf ${args.join(' ')}". Only version, allow-listed curl GETs ` +
      'and logs --recent are read-only.'
  );
}
