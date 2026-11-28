import { XMLParser } from 'fast-xml-parser';
import { asArray, isRecord } from '../utils';

export type ODataVersion = '2' | '4' | 'unknown';

export interface PropertyDefinition {
  name: string;
  type: string;
  nullable: boolean;
  maxLength?: number;
  precision?: number;
  scale?: number;
  defaultValue?: string;
  key: boolean;
  annotations: Record<string, string>;
}

export interface NavigationPropertyDefinition {
  name: string;
  type?: string;
  relationship?: string;
  toRole?: string;
  multiplicity?: string;
  containsTarget?: boolean;
}

export interface EntityTypeDefinition {
  name: string;
  namespace: string;
  baseType?: string;
  key: string[];
  properties: Map<string, PropertyDefinition>;
  navigationProperties: Map<string, NavigationPropertyDefinition>;
  annotations: Record<string, string>;
}

export interface EntitySetDefinition {
  name: string;
  container: string;
  entityType: string;
  creatable?: boolean;
  updatable?: boolean;
  deletable?: boolean;
  pageable?: boolean;
  countable?: boolean;
  searchable?: boolean;
}

export interface ParameterDefinition {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue?: string;
}

export interface OperationDefinition {
  name: string;
  kind: 'action' | 'function';
  boundTo?: string;
  parameters: Map<string, ParameterDefinition>;
  returnType?: string;
}

export interface ODataModel {
  version: ODataVersion;
  namespaces: string[];
  entityTypes: Map<string, EntityTypeDefinition>;
  entitySets: Map<string, EntitySetDefinition>;
  operations: Map<string, OperationDefinition>;
}

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseAttributeValue: false,
  trimValues: true,
});

/** Parses an EDMX ($metadata) document into the normalized model used by the diff. */
export function parseMetadataXml(xml: string): ODataModel {
  const parsed: unknown = parser.parse(xml);

  if (!isRecord(parsed)) {
    throw new Error('The metadata document is not an XML object.');
  }

  const edmx = findNode(parsed, 'Edmx');

  if (!edmx) {
    throw new Error('The metadata document has no edmx:Edmx root element.');
  }

  const dataServices = findNode(edmx, 'DataServices');

  if (!dataServices) {
    throw new Error('The metadata document has no edmx:DataServices element.');
  }

  const versionText = attr(edmx, 'Version');
  const version: ODataVersion =
    versionText === '1.0' ? '2' : versionText?.startsWith('4') ? '4' : 'unknown';
  const schemas = asArray(dataServices.Schema).filter(isRecord);

  if (schemas.length === 0) {
    throw new Error('The metadata document has no Schema elements.');
  }

  const aliases = new Map<string, string>();
  const namespaces: string[] = [];
  const entityTypes = new Map<string, EntityTypeDefinition>();
  const entitySets = new Map<string, EntitySetDefinition>();
  const operations = new Map<string, OperationDefinition>();

  for (const schema of schemas) {
    const namespace = attr(schema, 'Namespace') ?? '';
    const alias = attr(schema, 'Alias');

    if (namespace) {
      namespaces.push(namespace);

      if (alias) {
        aliases.set(alias, namespace);
      }
    }
  }

  for (const schema of schemas) {
    const namespace = attr(schema, 'Namespace') ?? '';

    for (const rawType of asArray(schema.EntityType).filter(isRecord)) {
      const entityType = readEntityType(rawType, namespace, aliases);

      if (entityType) {
        entityTypes.set(entityType.name, entityType);
      }
    }

    for (const rawAction of asArray(schema.Action).filter(isRecord)) {
      const operation = readOperation(rawAction, 'action', namespace, aliases, undefined);

      if (operation) {
        operations.set(operation.name, operation);
      }
    }

    for (const rawFunction of asArray(schema.Function).filter(isRecord)) {
      const operation = readOperation(rawFunction, 'function', namespace, aliases, undefined);

      if (operation) {
        operations.set(operation.name, operation);
      }
    }

    for (const container of asArray(schema.EntityContainer).filter(isRecord)) {
      readContainer(container, namespace, aliases, entitySets, operations);
    }
  }

  resolveInheritance(entityTypes);

  return { version, namespaces, entityTypes, entitySets, operations };
}

function readEntityType(
  node: XmlNode,
  namespace: string,
  aliases: Map<string, string>
): EntityTypeDefinition | undefined {
  const name = attr(node, 'Name');

  if (!name) {
    return undefined;
  }

  const keyNode = findNode(node, 'Key');
  const key = asArray(keyNode?.PropertyRef)
    .filter(isRecord)
    .map((entry) => attr(entry, 'Name'))
    .filter((entry): entry is string => Boolean(entry));
  const properties = new Map<string, PropertyDefinition>();
  const navigationProperties = new Map<string, NavigationPropertyDefinition>();
  const annotations = readAnnotations(node);

  for (const rawProperty of asArray(node.Property).filter(isRecord)) {
    const propertyName = attr(rawProperty, 'Name');

    if (!propertyName) {
      continue;
    }

    properties.set(propertyName, {
      name: propertyName,
      type:
        expandType(attr(rawProperty, 'Type') ?? 'Edm.String', namespace, aliases) ?? 'Edm.String',
      nullable: readBoolean(attr(rawProperty, 'Nullable')) ?? true,
      maxLength: readNumber(attr(rawProperty, 'MaxLength')),
      precision: readNumber(attr(rawProperty, 'Precision')),
      scale: readNumber(attr(rawProperty, 'Scale')),
      defaultValue: attr(rawProperty, 'DefaultValue'),
      key: key.includes(propertyName),
      annotations: readAnnotations(rawProperty),
    });
  }

  for (const rawNavigation of asArray(node.NavigationProperty).filter(isRecord)) {
    const navigationName = attr(rawNavigation, 'Name');

    if (!navigationName) {
      continue;
    }

    navigationProperties.set(navigationName, {
      name: navigationName,
      type: expandType(attr(rawNavigation, 'Type'), namespace, aliases),
      relationship: attr(rawNavigation, 'Relationship'),
      toRole: attr(rawNavigation, 'ToRole'),
      multiplicity: attr(rawNavigation, 'Multiplicity'),
      containsTarget: readBoolean(attr(rawNavigation, 'ContainsTarget')),
    });
  }

  const baseType = attr(node, 'BaseType');

  return {
    name: `${namespace}.${name}`,
    namespace,
    baseType: baseType ? expandType(baseType, namespace, aliases) : undefined,
    key,
    properties,
    navigationProperties,
    annotations,
  };
}

function readContainer(
  container: XmlNode,
  namespace: string,
  aliases: Map<string, string>,
  entitySets: Map<string, EntitySetDefinition>,
  operations: Map<string, OperationDefinition>
): void {
  const containerName = attr(container, 'Name') ?? 'EntityContainer';

  for (const rawSet of asArray(container.EntitySet).filter(isRecord)) {
    const name = attr(rawSet, 'Name');
    const entityType = attr(rawSet, 'EntityType');

    if (!name || !entityType) {
      continue;
    }

    entitySets.set(`${containerName}.${name}`, {
      name,
      container: containerName,
      entityType: expandType(entityType, namespace, aliases) ?? entityType,
      creatable: readBoolean(attr(rawSet, 'creatable')),
      updatable: readBoolean(attr(rawSet, 'updatable')),
      deletable: readBoolean(attr(rawSet, 'deletable')),
      pageable: readBoolean(attr(rawSet, 'pageable')),
      countable: readBoolean(attr(rawSet, 'countable')),
      searchable: readBoolean(attr(rawSet, 'searchable')),
    });
  }

  for (const rawImport of asArray(container.ActionImport).filter(isRecord)) {
    const name = attr(rawImport, 'Name');
    const action = attr(rawImport, 'Action');

    if (name && action) {
      operations.set(`${containerName}.${name}`, {
        name: `${containerName}.${name}`,
        kind: 'action',
        parameters: new Map(),
        returnType: expandType(action, namespace, aliases),
      });
    }
  }

  for (const rawImport of asArray(container.FunctionImport).filter(isRecord)) {
    const name = attr(rawImport, 'Name');
    const functionName = attr(rawImport, 'Function');

    if (name && functionName) {
      operations.set(`${containerName}.${name}`, {
        name: `${containerName}.${name}`,
        kind: 'function',
        parameters: readParameters(rawImport, namespace, aliases),
        returnType: expandType(attr(rawImport, 'ReturnType'), namespace, aliases),
      });
    }
  }
}

function readOperation(
  node: XmlNode,
  kind: 'action' | 'function',
  namespace: string,
  aliases: Map<string, string>,
  boundTo: string | undefined
): OperationDefinition | undefined {
  const name = attr(node, 'Name');

  if (!name) {
    return undefined;
  }

  return {
    name: `${namespace}.${name}`,
    kind,
    boundTo,
    parameters: readParameters(node, namespace, aliases),
    returnType: expandType(attr(node, 'ReturnType'), namespace, aliases),
  };
}

function readParameters(
  node: XmlNode,
  namespace: string,
  aliases: Map<string, string>
): Map<string, ParameterDefinition> {
  const parameters = new Map<string, ParameterDefinition>();

  for (const rawParameter of asArray(node.Parameter).filter(isRecord)) {
    const name = attr(rawParameter, 'Name');

    if (!name) {
      continue;
    }

    parameters.set(name, {
      name,
      type:
        expandType(attr(rawParameter, 'Type') ?? 'Edm.String', namespace, aliases) ?? 'Edm.String',
      nullable: readBoolean(attr(rawParameter, 'Nullable')) ?? true,
      defaultValue: attr(rawParameter, 'DefaultValue'),
    });
  }

  return parameters;
}

function resolveInheritance(entityTypes: Map<string, EntityTypeDefinition>): void {
  for (const entityType of entityTypes.values()) {
    let base = entityType.baseType ? entityTypes.get(entityType.baseType) : undefined;

    while (base) {
      for (const [name, property] of base.properties) {
        if (!entityType.properties.has(name)) {
          entityType.properties.set(name, property);
        }
      }

      for (const [name, navigation] of base.navigationProperties) {
        if (!entityType.navigationProperties.has(name)) {
          entityType.navigationProperties.set(name, navigation);
        }
      }

      base = base.baseType ? entityTypes.get(base.baseType) : undefined;
    }
  }
}

function readAnnotations(node: XmlNode): Record<string, string> {
  const annotations: Record<string, string> = {};

  for (const rawAnnotation of asArray(node.Annotation).filter(isRecord)) {
    const term = attr(rawAnnotation, 'Term');

    if (!term) {
      continue;
    }

    const value =
      attr(rawAnnotation, 'String') ??
      attr(rawAnnotation, 'Bool') ??
      attr(rawAnnotation, 'Int') ??
      attr(rawAnnotation, 'EnumMember') ??
      attr(rawAnnotation, 'Path') ??
      textOf(rawAnnotation['#text']);

    if (value !== undefined) {
      annotations[term] = value;
    }
  }

  return annotations;
}

function findNode(node: XmlNode, name: string): XmlNode | undefined {
  const value = node[name];

  if (isRecord(value)) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.find(isRecord);
  }

  return undefined;
}

function attr(node: XmlNode | undefined, name: string): string | undefined {
  if (!node) {
    return undefined;
  }

  const candidates = [`@_${name}`, `@_sap:${name}`, `@_sap_${name}`, name];

  for (const candidate of candidates) {
    const value = node[candidate];

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
  }

  return undefined;
}

function readBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) {
    return undefined;
  }

  return /^(true|1)$/i.test(value) ? true : /^(false|0)$/i.test(value) ? false : undefined;
}

function readNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === 'Max') {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
}

/** Expands an alias-qualified OData type name to its namespace-qualified form. */
export function expandType(
  type: string | undefined,
  namespace: string,
  aliases: Map<string, string>
): string | undefined {
  if (!type) {
    return undefined;
  }

  const collection = type.match(/^Collection\((.*)\)$/);
  const inner = collection ? (collection[1] ?? type) : type;
  const parts = inner.split('.');

  let expanded: string;

  if (parts.length > 1) {
    const alias = aliases.get(parts[0] ?? '');
    expanded = alias ? `${alias}.${parts.slice(1).join('.')}` : inner;
  } else {
    expanded = namespace ? `${namespace}.${inner}` : inner;
  }

  return collection ? `Collection(${expanded})` : expanded;
}

/** Reads a metadata document from a file path or an HTTP(S) URL. */
export async function loadMetadata(input: string): Promise<string> {
  if (/^https?:\/\//i.test(input)) {
    const response = await fetch(input, {
      headers: { accept: 'application/xml, text/xml, */*' },
      signal: AbortSignal.timeout(30000),
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch ${input}: ${response.status} ${response.statusText}`);
    }

    return response.text();
  }

  const { readFile } = await import('node:fs/promises');
  return readFile(input, 'utf8');
}
