import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { BindingCollection, BindingSourceOptions, ServiceBinding } from './types';
import { isRecord } from '../utils';

/** Loads service bindings from explicit files, default CAP files and the environment. */
export async function loadBindings(options: BindingSourceOptions = {}): Promise<BindingCollection> {
  const cwd = options.cwd ?? process.cwd();
  const sources: string[] = [];
  const services: Record<string, ServiceBinding[]> = {};
  let vcapApplication: Record<string, unknown> | undefined;
  const files = [...(options.sourceFiles ?? [])];

  if (options.includeDefaultFiles !== false && files.length === 0) {
    files.push(path.join(cwd, 'default-env.json'), path.join(cwd, '.cdsrc-private.json'));
  }

  if (options.useEnvironment !== false) {
    const merged = mergeSource(parseEnvironment(process.env.VCAP_SERVICES), 'environment');
    mergeServices(services, merged.services);

    if (merged.vcapApplication) {
      vcapApplication = merged.vcapApplication;
    }

    if (Object.keys(merged.services).length > 0) {
      sources.push('environment');
    }
  }

  for (const file of files) {
    const text = await readSourceFile(file, options.includeDefaultFiles !== false);

    if (text === undefined) {
      continue;
    }

    const parsed = parseBindingSource(text, file);
    mergeServices(services, parsed.services);

    if (parsed.vcapApplication) {
      vcapApplication = parsed.vcapApplication;
    }

    sources.push(file);
  }

  return { services, sources, vcapApplication };
}

/** Parses one JSON service-key, VCAP_SERVICES or CAP private-config document. */
export function parseBindingSource(text: string, label = 'source'): BindingCollection {
  const jsonText = extractJson(text);
  let parsed: unknown;

  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error(`Cannot parse service bindings from ${label}: the content is not JSON.`);
  }

  return mergeSource(parsed, label);
}

/** Finds a service binding by name, label or tag substring. */
export function findService(
  bindings: BindingCollection,
  matcher: string | RegExp
): ServiceBinding | undefined {
  const test =
    typeof matcher === 'string'
      ? (value: string) => value.includes(matcher)
      : (value: string) => matcher.test(value);

  for (const [name, entries] of Object.entries(bindings.services)) {
    for (const entry of entries) {
      if (
        test(name) ||
        test(entry.name) ||
        (entry.label !== undefined && test(entry.label)) ||
        (entry.tags ?? []).some(test)
      ) {
        return entry;
      }
    }
  }

  return undefined;
}

export function findDestinationBinding(bindings: BindingCollection): ServiceBinding | undefined {
  return findService(bindings, /destination/i);
}

export function findConnectivityBinding(bindings: BindingCollection): ServiceBinding | undefined {
  return findService(bindings, /connectivity/i);
}

export function findXsuaaBinding(bindings: BindingCollection): ServiceBinding | undefined {
  return findService(bindings, /xsuaa|identity|ias/i);
}

/** Reads the first string value among candidate keys from a credentials record. */
export function credentialValue(
  credentials: Record<string, unknown> | undefined,
  ...keys: string[]
): string | undefined {
  if (!credentials) {
    return undefined;
  }

  for (const key of keys) {
    const value = credentials[key];

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number') {
      return String(value);
    }
  }

  return undefined;
}

function mergeSource(parsed: unknown, label: string): BindingCollection {
  const sources = [label];

  if (!isRecord(parsed)) {
    return { services: {}, sources };
  }

  const vcapApplication = isRecord(parsed.VCAP_APPLICATION) ? parsed.VCAP_APPLICATION : undefined;

  if (isRecord(parsed.VCAP_SERVICES)) {
    return {
      services: parseVcapServices(parsed.VCAP_SERVICES),
      sources,
      vcapApplication,
    };
  }

  if (isRecord(parsed.requires)) {
    return {
      services: parseCdsRequires(parsed.requires),
      sources,
      vcapApplication,
    };
  }

  if (isRecord(parsed.credentials)) {
    return {
      services: {
        [String(parsed.label ?? parsed.name ?? label)]: [toServiceBinding(parsed, label)],
      },
      sources,
      vcapApplication,
    };
  }

  const looksLikeVcap = Object.values(parsed).some(
    (value) =>
      Array.isArray(value) && value.some((entry) => isRecord(entry) && isRecord(entry.credentials))
  );

  if (looksLikeVcap) {
    return {
      services: parseVcapServices(parsed),
      sources,
      vcapApplication,
    };
  }

  return { services: {}, sources };
}

function parseVcapServices(value: Record<string, unknown>): Record<string, ServiceBinding[]> {
  const services: Record<string, ServiceBinding[]> = {};

  for (const [name, entries] of Object.entries(value)) {
    if (!Array.isArray(entries)) {
      continue;
    }

    services[name] = entries.filter(isRecord).map((entry) => toServiceBinding(entry, name));
  }

  return services;
}

function parseCdsRequires(requires: Record<string, unknown>): Record<string, ServiceBinding[]> {
  const services: Record<string, ServiceBinding[]> = {};

  for (const [name, entry] of Object.entries(requires)) {
    if (!isRecord(entry)) {
      continue;
    }

    const credentials = findCredentials(entry);

    if (credentials) {
      services[name] = [
        {
          name,
          label: typeof entry.kind === 'string' ? entry.kind : name,
          plan: typeof entry.plan === 'string' ? entry.plan : undefined,
          tags: Array.isArray(entry.tags) ? entry.tags.map(String) : undefined,
          credentials,
        },
      ];
    }
  }

  return services;
}

function findCredentials(entry: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(entry.credentials)) {
    return entry.credentials;
  }

  for (const value of Object.values(entry)) {
    if (isRecord(value) && isRecord(value.credentials)) {
      return value.credentials;
    }
  }

  return undefined;
}

function toServiceBinding(entry: Record<string, unknown>, fallbackName: string): ServiceBinding {
  return {
    name: typeof entry.name === 'string' ? entry.name : fallbackName,
    label: typeof entry.label === 'string' ? entry.label : undefined,
    plan: typeof entry.plan === 'string' ? entry.plan : undefined,
    tags: Array.isArray(entry.tags) ? entry.tags.map(String) : undefined,
    credentials: isRecord(entry.credentials) ? entry.credentials : {},
  };
}

function mergeServices(
  target: Record<string, ServiceBinding[]>,
  source: Record<string, ServiceBinding[]>
): void {
  for (const [name, entries] of Object.entries(source)) {
    target[name] = [...(target[name] ?? []), ...entries];
  }
}

async function readSourceFile(file: string, optional: boolean): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined;

    if (optional && code === 'ENOENT') {
      return undefined;
    }

    throw error;
  }
}

function parseEnvironment(value: string | undefined): unknown {
  if (!value) {
    return undefined;
  }

  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function extractJson(text: string): string {
  const trimmed = text.trim();

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return trimmed;
  }

  const marker = text.search(/["']?VCAP_SERVICES["']?\s*:/);
  const brace = marker >= 0 ? text.indexOf('{', marker) : -1;

  if (brace >= 0) {
    return extractBalancedObject(text, brace);
  }

  return trimmed;
}

function extractBalancedObject(text: string, start: number): string {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }

      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;

      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return text.slice(start);
}
