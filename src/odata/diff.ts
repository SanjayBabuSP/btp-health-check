import type {
  EntitySetDefinition,
  EntityTypeDefinition,
  NavigationPropertyDefinition,
  ODataModel,
  OperationDefinition,
  PropertyDefinition,
} from './metadata';
import { parseMetadataXml } from './metadata';

export type DiffSeverity = 'breaking' | 'risky' | 'compatible';

export interface DiffFinding {
  severity: DiffSeverity;
  code: string;
  target: string;
  message: string;
  before?: string;
  after?: string;
}

export interface DiffSummary {
  breaking: number;
  risky: number;
  compatible: number;
  total: number;
}

export interface DiffReport {
  tool: 'odata-contract-diff';
  generatedAt: string;
  baseline: string;
  current: string;
  versions: { baseline: string; current: string };
  summary: DiffSummary;
  findings: DiffFinding[];
}

export interface DiffOptions {
  baselineLabel?: string;
  currentLabel?: string;
  includeAnnotations?: boolean;
}

export type FailOn = 'never' | 'breaking' | 'risky' | 'any';

/** Compares two parsed OData models and classifies every change. */
export function diffModels(
  baseline: ODataModel,
  current: ODataModel,
  options: DiffOptions = {}
): DiffReport {
  const findings: DiffFinding[] = [];
  const create = (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    before?: string,
    after?: string
  ): void => {
    findings.push({ severity, code, target, message, before, after });
  };
  const creatableTypes = creatableEntityTypes(current);

  for (const name of sortedUnion(baseline.entityTypes, current.entityTypes)) {
    const before = baseline.entityTypes.get(name);
    const after = current.entityTypes.get(name);

    if (before && !after) {
      create('breaking', 'entity-type-removed', name, `Entity type "${name}" was removed.`);
      continue;
    }

    if (!before && after) {
      create('compatible', 'entity-type-added', name, `Entity type "${name}" was added.`);
      continue;
    }

    if (!before || !after) {
      continue;
    }

    diffEntityType(before, after, creatableTypes, options, create);
  }

  for (const name of sortedUnion(baseline.entitySets, current.entitySets)) {
    const before = baseline.entitySets.get(name);
    const after = current.entitySets.get(name);

    if (before && !after) {
      create('breaking', 'entity-set-removed', name, `Entity set "${name}" was removed.`);
      continue;
    }

    if (!before && after) {
      create('compatible', 'entity-set-added', name, `Entity set "${name}" was added.`);
      continue;
    }

    if (before && after) {
      diffEntitySet(before, after, create);
    }
  }

  for (const name of sortedUnion(baseline.operations, current.operations)) {
    const before = baseline.operations.get(name);
    const after = current.operations.get(name);

    if (before && !after) {
      create('breaking', 'operation-removed', name, `Operation "${name}" was removed.`);
      continue;
    }

    if (!before && after) {
      create('compatible', 'operation-added', name, `Operation "${name}" was added.`);
      continue;
    }

    if (before && after) {
      diffOperation(before, after, create);
    }
  }

  const summary = summarize(findings);

  return {
    tool: 'odata-contract-diff',
    generatedAt: new Date().toISOString(),
    baseline: options.baselineLabel ?? 'baseline',
    current: options.currentLabel ?? 'current',
    versions: { baseline: baseline.version, current: current.version },
    summary,
    findings,
  };
}

/** Parses two metadata documents and returns their contract diff. */
export function diffMetadataXml(
  baselineXml: string,
  currentXml: string,
  options: DiffOptions = {}
): DiffReport {
  return diffModels(parseMetadataXml(baselineXml), parseMetadataXml(currentXml), options);
}

/** True when the report contains a finding at or above the selected threshold. */
export function hasFindingsAtOrAbove(report: DiffReport, failOn: FailOn): boolean {
  if (failOn === 'never') {
    return false;
  }

  if (failOn === 'any') {
    return report.summary.total > 0;
  }

  if (failOn === 'breaking') {
    return report.summary.breaking > 0;
  }

  return report.summary.breaking + report.summary.risky > 0;
}

/** Counts findings by severity. */
export function summarize(findings: DiffFinding[]): DiffSummary {
  const summary: DiffSummary = { breaking: 0, risky: 0, compatible: 0, total: findings.length };

  for (const finding of findings) {
    summary[finding.severity] += 1;
  }

  return summary;
}

function diffEntityType(
  before: EntityTypeDefinition,
  after: EntityTypeDefinition,
  creatableTypes: Set<string>,
  options: DiffOptions,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  const target = before.name;

  if (before.key.join(',') !== after.key.join(',')) {
    create(
      'breaking',
      'key-changed',
      target,
      `Key changed from [${before.key.join(', ')}] to [${after.key.join(', ')}].`,
      before.key.join(', '),
      after.key.join(', ')
    );
  }

  for (const name of sortedUnion(before.properties, after.properties)) {
    const oldProperty = before.properties.get(name);
    const newProperty = after.properties.get(name);
    const propertyTarget = `${target}/${name}`;

    if (oldProperty && !newProperty) {
      create(
        'breaking',
        'property-removed',
        propertyTarget,
        `Property "${name}" was removed.`,
        oldProperty.type
      );
      continue;
    }

    if (!oldProperty && newProperty) {
      const required = !newProperty.nullable && newProperty.defaultValue === undefined;

      if (required && creatableTypes.has(after.name)) {
        create(
          'breaking',
          'required-property-added',
          propertyTarget,
          `Non-nullable property "${name}" without a default was added to a creatable entity.`,
          undefined,
          newProperty.type
        );
      } else {
        create(
          'compatible',
          'property-added',
          propertyTarget,
          `Property "${name}" was added (${newProperty.nullable ? 'nullable' : 'non-nullable'}).`,
          undefined,
          newProperty.type
        );
      }

      continue;
    }

    if (oldProperty && newProperty) {
      diffProperty(oldProperty, newProperty, propertyTarget, create);
    }
  }

  for (const name of sortedUnion(before.navigationProperties, after.navigationProperties)) {
    const oldNavigation = before.navigationProperties.get(name);
    const newNavigation = after.navigationProperties.get(name);
    const navigationTarget = `${target}/${name}`;

    if (oldNavigation && !newNavigation) {
      create(
        'breaking',
        'navigation-property-removed',
        navigationTarget,
        `Navigation property "${name}" was removed.`
      );
      continue;
    }

    if (!oldNavigation && newNavigation) {
      create(
        'compatible',
        'navigation-property-added',
        navigationTarget,
        `Navigation property "${name}" was added.`
      );
      continue;
    }

    if (oldNavigation && newNavigation) {
      diffNavigation(oldNavigation, newNavigation, navigationTarget, create);
    }
  }

  if (options.includeAnnotations) {
    diffAnnotations(before.annotations, after.annotations, target, create);
  }
}

function diffProperty(
  before: PropertyDefinition,
  after: PropertyDefinition,
  target: string,
  create: (
    severity: DiffSeverity,
    code: string,
    message: string,
    target: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  if (before.type !== after.type) {
    create(
      'breaking',
      'property-type-changed',
      target,
      `Type changed from ${before.type} to ${after.type}.`,
      before.type,
      after.type
    );
    return;
  }

  if (before.maxLength !== undefined && after.maxLength !== undefined) {
    if (after.maxLength < before.maxLength) {
      create(
        'breaking',
        'max-length-narrowed',
        target,
        `MaxLength narrowed from ${before.maxLength} to ${after.maxLength}.`,
        String(before.maxLength),
        String(after.maxLength)
      );
    } else if (after.maxLength > before.maxLength) {
      create(
        'compatible',
        'max-length-widened',
        target,
        `MaxLength widened from ${before.maxLength} to ${after.maxLength}.`,
        String(before.maxLength),
        String(after.maxLength)
      );
    }
  }

  if (
    before.precision !== undefined &&
    after.precision !== undefined &&
    after.precision < before.precision
  ) {
    create(
      'breaking',
      'precision-narrowed',
      target,
      `Precision narrowed from ${before.precision} to ${after.precision}.`,
      String(before.precision),
      String(after.precision)
    );
  }

  if (before.scale !== after.scale && (before.scale !== undefined || after.scale !== undefined)) {
    create(
      'risky',
      'scale-changed',
      target,
      `Scale changed from ${before.scale ?? 'default'} to ${after.scale ?? 'default'}.`,
      String(before.scale),
      String(after.scale)
    );
  }

  if (before.nullable !== after.nullable) {
    if (before.nullable && !after.nullable) {
      create(
        'breaking',
        'nullable-narrowed',
        target,
        'Property changed from nullable to non-nullable.'
      );
    } else {
      create(
        'risky',
        'nullable-widened',
        target,
        'Property changed from non-nullable to nullable; consumers may assume non-null.'
      );
    }
  }

  if (before.defaultValue !== after.defaultValue) {
    create(
      'risky',
      'default-changed',
      target,
      `Default value changed from ${before.defaultValue ?? 'none'} to ${
        after.defaultValue ?? 'none'
      }.`
    );
  }

  if (before.key !== after.key) {
    create(
      'breaking',
      'key-property-changed',
      target,
      after.key ? 'Property became part of the key.' : 'Property is no longer part of the key.'
    );
  }
}

function diffNavigation(
  before: NavigationPropertyDefinition,
  after: NavigationPropertyDefinition,
  target: string,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  if (before.type !== after.type || before.relationship !== after.relationship) {
    create('breaking', 'navigation-target-changed', target, 'Navigation target changed.');
  }

  if (before.toRole !== after.toRole) {
    create(
      'risky',
      'navigation-role-changed',
      target,
      `Navigation role changed from ${before.toRole ?? 'none'} to ${after.toRole ?? 'none'}.`
    );
  }

  if (before.multiplicity !== after.multiplicity) {
    const narrowing = isNarrowing(before.multiplicity, after.multiplicity);
    create(
      narrowing ? 'breaking' : 'compatible',
      'navigation-multiplicity-changed',
      target,
      `Multiplicity changed from ${before.multiplicity ?? 'unknown'} to ${
        after.multiplicity ?? 'unknown'
      }.`
    );
  }

  if (before.containsTarget === true && after.containsTarget !== true) {
    create('breaking', 'contains-target-removed', target, 'ContainsTarget was removed.');
  }
}

function diffEntitySet(
  before: EntitySetDefinition,
  after: EntitySetDefinition,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  const target = `${before.container}.${before.name}`;

  if (before.entityType !== after.entityType) {
    create(
      'breaking',
      'entity-set-type-changed',
      target,
      `Entity set type changed from ${before.entityType} to ${after.entityType}.`
    );
  }

  flipFlag(before.creatable, after.creatable, 'creatable', target, create);
  flipFlag(before.updatable, after.updatable, 'updatable', target, create);
  flipFlag(before.deletable, after.deletable, 'deletable', target, create);
  flipFlag(before.pageable, after.pageable, 'pageable', target, create);
  flipFlag(before.countable, after.countable, 'countable', target, create);
  flipFlag(before.searchable, after.searchable, 'searchable', target, create);
}

function flipFlag(
  before: boolean | undefined,
  after: boolean | undefined,
  name: string,
  target: string,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  const previous = before ?? true;
  const next = after ?? true;

  if (previous === next) {
    return;
  }

  create(
    next ? 'compatible' : 'breaking',
    `entity-set-${name}-changed`,
    target,
    `Entity set ${name} changed from ${previous} to ${next}.`,
    String(previous),
    String(next)
  );
}

function diffOperation(
  before: OperationDefinition,
  after: OperationDefinition,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  const target = before.name;

  if (before.kind !== after.kind) {
    create(
      'breaking',
      'operation-kind-changed',
      target,
      `Operation kind changed from ${before.kind} to ${after.kind}.`
    );
  }

  if (before.returnType !== after.returnType) {
    create(
      'breaking',
      'operation-return-type-changed',
      target,
      `Return type changed from ${before.returnType ?? 'none'} to ${after.returnType ?? 'none'}.`
    );
  }

  for (const name of sortedUnion(before.parameters, after.parameters)) {
    const oldParameter = before.parameters.get(name);
    const newParameter = after.parameters.get(name);

    if (oldParameter && !newParameter) {
      create(
        'breaking',
        'operation-parameter-removed',
        `${target}/${name}`,
        `Parameter "${name}" was removed.`
      );
      continue;
    }

    if (!oldParameter && newParameter) {
      const required = !newParameter.nullable && newParameter.defaultValue === undefined;
      create(
        required ? 'breaking' : 'compatible',
        required ? 'required-operation-parameter-added' : 'operation-parameter-added',
        `${target}/${name}`,
        required
          ? `Required parameter "${name}" was added.`
          : `Optional parameter "${name}" was added.`
      );
      continue;
    }

    if (oldParameter && newParameter && oldParameter.type !== newParameter.type) {
      create(
        'breaking',
        'operation-parameter-type-changed',
        `${target}/${name}`,
        `Parameter "${name}" type changed from ${oldParameter.type} to ${newParameter.type}.`
      );
    }
  }
}

function diffAnnotations(
  before: Record<string, string>,
  after: Record<string, string>,
  target: string,
  create: (
    severity: DiffSeverity,
    code: string,
    target: string,
    message: string,
    beforeText?: string,
    afterText?: string
  ) => void
): void {
  for (const term of sortedUnionRecords(before, after)) {
    const oldValue = before[term];
    const newValue = after[term];

    if (oldValue !== undefined && newValue === undefined) {
      create(
        'risky',
        'annotation-removed',
        `${target}@${term}`,
        `Annotation "${term}" was removed.`
      );
    } else if (oldValue === undefined && newValue !== undefined) {
      create(
        'compatible',
        'annotation-added',
        `${target}@${term}`,
        `Annotation "${term}" was added.`
      );
    } else if (oldValue !== newValue) {
      create(
        'risky',
        'annotation-changed',
        `${target}@${term}`,
        `Annotation "${term}" changed from "${oldValue}" to "${newValue}".`
      );
    }
  }
}

function creatableEntityTypes(model: ODataModel): Set<string> {
  const types = new Set<string>();

  for (const entitySet of model.entitySets.values()) {
    if (entitySet.creatable !== false) {
      types.add(entitySet.entityType);
    }
  }

  return types;
}

function isNarrowing(before: string | undefined, after: string | undefined): boolean {
  const oldMax = maxRank(before);
  const newMax = maxRank(after);
  const oldMin = minRank(before);
  const newMin = minRank(after);

  return newMax < oldMax || newMin > oldMin;
}

function maxRank(value: string | undefined): number {
  if (value === '*') {
    return 2;
  }

  if (value === '0..1' || value === '1') {
    return 1;
  }

  return 0;
}

function minRank(value: string | undefined): number {
  return value === '1' ? 1 : 0;
}

function sortedUnion<T>(left: Map<string, T>, right: Map<string, T>): string[] {
  return [...new Set([...left.keys(), ...right.keys()])].sort();
}

function sortedUnionRecords(left: Record<string, string>, right: Record<string, string>): string[] {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
}
