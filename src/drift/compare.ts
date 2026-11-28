import type {
  CfBinding,
  CfDestination,
  CfHealthCheckSnapshot,
  CfSnapshot,
  DriftFinding,
  DriftReport,
  DriftRules,
} from './types';
import { matchesPath } from '../utils';

/** Compares two normalized CF snapshots and marks expected differences. */
export function compareSnapshots(
  left: CfSnapshot,
  right: CfSnapshot,
  rules: DriftRules = {}
): DriftReport {
  const findings: DriftFinding[] = [];
  const expectedRules = [...(rules.expected ?? []), ...(rules.ignore ?? [])];
  const expectedFor = (path: string): string | undefined => {
    for (const rule of expectedRules) {
      if (matchesPath(rule.path, path) || matchesPath(rule.path, path.replace(/^\w+\./, ''))) {
        return rule.reason ?? 'listed in the drift rules';
      }
    }

    return undefined;
  };
  const add = (
    path: string,
    kind: DriftFinding['kind'],
    leftValue?: string,
    rightValue?: string
  ): void => {
    const reason = expectedFor(path);

    findings.push({
      path,
      kind,
      severity: reason ? 'info' : 'warning',
      left: leftValue,
      right: rightValue,
      expected: reason !== undefined,
      reason,
    });
  };

  compareRecords(left.env, right.env, 'env', add);
  compareBindings(left.bindings, right.bindings, 'bindings', add);
  compareRoutes(left.routes, right.routes, add);
  compareProcesses(left, right, add);
  compareDestinations(left.destinations ?? [], right.destinations ?? [], add);
  compareHealthChecks(left, right, add);
  compareEnvGroups(left, right, add);

  for (const field of ['appState', 'sshEnabled', 'nodeEnv', 'nodeOptions'] as const) {
    if (left[field] !== right[field]) {
      add(field, 'changed', String(left[field] ?? ''), String(right[field] ?? ''));
    }
  }

  if (left.nodeVersion?.major !== right.nodeVersion?.major) {
    add(
      'nodeVersion.major',
      'changed',
      String(left.nodeVersion?.major ?? ''),
      String(right.nodeVersion?.major ?? '')
    );
  }

  if (left.nodeVersion?.raw !== right.nodeVersion?.raw) {
    add('nodeVersion.raw', 'changed', left.nodeVersion?.raw, right.nodeVersion?.raw);
  }

  if (join(left.buildpacks) !== join(right.buildpacks)) {
    add('buildpacks', 'changed', join(left.buildpacks), join(right.buildpacks));
  }

  if (left.stack !== right.stack) {
    add('stack', 'changed', left.stack, right.stack);
  }

  const summary = {
    added: findings.filter((finding) => finding.kind === 'added').length,
    removed: findings.filter((finding) => finding.kind === 'removed').length,
    changed: findings.filter((finding) => finding.kind === 'changed').length,
    expected: findings.filter((finding) => finding.expected).length,
    unexpected: findings.filter((finding) => !finding.expected).length,
    total: findings.length,
  };

  return {
    tool: 'cf-env-drift',
    generatedAt: new Date().toISOString(),
    left: left.app,
    right: right.app,
    summary,
    findings: findings.sort((a, b) => a.path.localeCompare(b.path)),
  };
}

/** True when at least one difference is not declared as expected. */
export function hasUnexpectedDrift(report: DriftReport): boolean {
  return report.summary.unexpected > 0;
}

type AddFinding = (
  path: string,
  kind: DriftFinding['kind'],
  leftValue?: string,
  rightValue?: string
) => void;

function compareRecords(
  left: Record<string, string>,
  right: Record<string, string>,
  prefix: string,
  add: AddFinding
): void {
  for (const key of union(Object.keys(left), Object.keys(right))) {
    const path = `${prefix}.${key}`;
    const leftValue = left[key];
    const rightValue = right[key];

    if (leftValue !== undefined && rightValue === undefined) {
      add(path, 'removed', leftValue);
    } else if (leftValue === undefined && rightValue !== undefined) {
      add(path, 'added', undefined, rightValue);
    } else if (leftValue !== rightValue) {
      add(path, 'changed', leftValue, rightValue);
    }
  }
}

function compareBindings(
  left: CfBinding[],
  right: CfBinding[],
  prefix: string,
  add: AddFinding
): void {
  const leftMap = new Map(left.map((binding) => [binding.name, binding]));
  const rightMap = new Map(right.map((binding) => [binding.name, binding]));

  for (const name of union([...leftMap.keys()], [...rightMap.keys()])) {
    const oldBinding = leftMap.get(name);
    const newBinding = rightMap.get(name);
    const path = `${prefix}.${name}`;

    if (oldBinding && !newBinding) {
      add(path, 'removed', describeBinding(oldBinding));
      continue;
    }

    if (!oldBinding && newBinding) {
      add(path, 'added', undefined, describeBinding(newBinding));
      continue;
    }

    if (oldBinding && newBinding) {
      for (const field of ['type', 'service', 'plan'] as const) {
        if (oldBinding[field] !== newBinding[field]) {
          add(`${path}.${field}`, 'changed', oldBinding[field], newBinding[field]);
        }
      }

      if (join(oldBinding.tags) !== join(newBinding.tags)) {
        add(`${path}.tags`, 'changed', join(oldBinding.tags), join(newBinding.tags));
      }
    }
  }
}

function compareRoutes(left: string[], right: string[], add: AddFinding): void {
  const leftSet = new Set(left);
  const rightSet = new Set(right);

  for (const route of leftSet) {
    if (!rightSet.has(route)) {
      add(`routes.${route}`, 'removed', route);
    }
  }

  for (const route of rightSet) {
    if (!leftSet.has(route)) {
      add(`routes.${route}`, 'added', undefined, route);
    }
  }
}

function compareProcesses(left: CfSnapshot, right: CfSnapshot, add: AddFinding): void {
  const leftMap = new Map(left.processes.map((process) => [process.type, process]));
  const rightMap = new Map(right.processes.map((process) => [process.type, process]));

  for (const type of union([...leftMap.keys()], [...rightMap.keys()])) {
    const oldProcess = leftMap.get(type);
    const newProcess = rightMap.get(type);
    const path = `processes.${type}`;

    if (oldProcess && !newProcess) {
      add(path, 'removed', `${oldProcess.instances}x${oldProcess.memoryMb}M`);
      continue;
    }

    if (!oldProcess && newProcess) {
      add(path, 'added', undefined, `${newProcess.instances}x${newProcess.memoryMb}M`);
      continue;
    }

    if (oldProcess && newProcess) {
      for (const field of ['instances', 'memoryMb', 'diskMb', 'command'] as const) {
        if (oldProcess[field] !== newProcess[field]) {
          add(
            `${path}.${field}`,
            'changed',
            String(oldProcess[field] ?? ''),
            String(newProcess[field] ?? '')
          );
        }
      }
    }
  }
}

function compareDestinations(left: CfDestination[], right: CfDestination[], add: AddFinding): void {
  const leftMap = new Map(left.map((destination) => [destination.name, destination]));
  const rightMap = new Map(right.map((destination) => [destination.name, destination]));

  for (const name of union([...leftMap.keys()], [...rightMap.keys()])) {
    const oldDestination = leftMap.get(name);
    const newDestination = rightMap.get(name);
    const path = `destinations.${name}`;

    if (oldDestination && !newDestination) {
      add(path, 'removed', name);
      continue;
    }

    if (!oldDestination && newDestination) {
      add(path, 'added', undefined, name);
      continue;
    }

    if (oldDestination && newDestination) {
      compareRecords(oldDestination.properties, newDestination.properties, path, add);
    }
  }
}

function compareHealthChecks(left: CfSnapshot, right: CfSnapshot, add: AddFinding): void {
  const leftChecks = new Map(Object.entries(left.healthChecks ?? {}));
  const rightChecks = new Map(Object.entries(right.healthChecks ?? {}));

  for (const type of union([...leftChecks.keys()], [...rightChecks.keys()])) {
    const leftCheck = leftChecks.get(type);
    const rightCheck = rightChecks.get(type);
    const path = `healthChecks.${type}`;

    if (!leftCheck) {
      add(path, 'added', undefined, describeHealthCheck(rightCheck));
      continue;
    }

    if (!rightCheck) {
      add(path, 'removed', describeHealthCheck(leftCheck));
      continue;
    }

    for (const field of ['type', 'endpoint', 'timeout', 'invocationTimeout'] as const) {
      if (leftCheck[field] !== rightCheck[field]) {
        add(
          `${path}.${field}`,
          'changed',
          String(leftCheck[field] ?? ''),
          String(rightCheck[field] ?? '')
        );
      }
    }
  }
}

function compareEnvGroups(left: CfSnapshot, right: CfSnapshot, add: AddFinding): void {
  for (const group of ['running', 'staging'] as const) {
    const leftNames = new Set(left.envGroups?.[group] ?? []);
    const rightNames = new Set(right.envGroups?.[group] ?? []);

    for (const name of leftNames) {
      if (!rightNames.has(name)) {
        add(`envGroups.${group}.${name}`, 'removed', name);
      }
    }

    for (const name of rightNames) {
      if (!leftNames.has(name)) {
        add(`envGroups.${group}.${name}`, 'added', undefined, name);
      }
    }
  }
}

function describeHealthCheck(check: CfHealthCheckSnapshot | undefined): string {
  if (!check) {
    return '';
  }

  return [check.type, check.endpoint, check.timeout, check.invocationTimeout]
    .filter((value) => value !== undefined)
    .join('/');
}

function describeBinding(binding: CfBinding): string {
  return [binding.type, binding.service, binding.plan].filter(Boolean).join('/') || binding.name;
}

function join(values: string[] | undefined): string | undefined {
  return values?.length ? values.join(', ') : undefined;
}

function union(left: string[], right: string[]): string[] {
  return [...new Set([...left, ...right])].sort();
}
