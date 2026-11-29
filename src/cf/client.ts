import { execFileSync } from 'node:child_process';
import { assertAllowedCliArgs, normalizeAllowedPath } from './allowlist';
import type { CfRunner } from './types';
import { isRecord, truncate } from '../utils';
import { redactText } from './redact';

export type { CfRunner };

/** Shape returned by a paginated v3 list request. */
export interface CfListResult<T> {
  resources: T[];
  included: Record<string, unknown[]>;
}

/** Options for the read-only v3 client. */
export interface CfClientOptions {
  runner?: CfRunner;
  maxResources?: number;
  onWarning?: (message: string) => void;
}

/** A CF API failure with the fields needed for a friendly explanation. */
export class CfApiError extends Error {
  readonly code?: number;
  readonly title?: string;
  readonly detail?: string;
  readonly path: string;

  constructor(options: { path: string; code?: number; title?: string; detail?: string }) {
    super(options.title ?? options.detail ?? `Cloud Foundry request failed: ${options.path}`);
    this.name = 'CfApiError';
    this.code = options.code;
    this.title = options.title;
    this.detail = options.detail === undefined ? undefined : redactText(options.detail);
    this.path = options.path;
  }
}

/** The read-only, pagination-aware v3 client. */
export interface CfClient {
  get<T = unknown>(path: string): Promise<T>;
  getText(path: string): Promise<string>;
  list<T = unknown>(path: string, options?: { max?: number }): Promise<T[]>;
  listWithIncluded<T = unknown>(path: string, options?: { max?: number }): Promise<CfListResult<T>>;
}

/** Default runner backed by the Cloud Foundry CLI. */
export function cfCliRunner(args: string[]): string {
  assertAllowedCliArgs(args);

  return execFileSync('cf', args, {
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 20 * 1024 * 1024,
  });
}

/** Creates a client that only issues GET requests through `cf curl`. */
export function createCfClient(options: CfClientOptions = {}): CfClient {
  const runner = options.runner ?? cfCliRunner;
  const maxResources = options.maxResources ?? 2000;
  const warn = options.onWarning ?? (() => undefined);

  const requestText = async (path: string): Promise<{ normalized: string; text: string }> => {
    const normalized = normalizeAllowedPath(path);
    let text: string;

    try {
      text = runner(['curl', normalized]);
    } catch (error) {
      throw new CfApiError({
        path: normalized,
        title: 'The Cloud Foundry CLI call failed.',
        detail: redactText(error instanceof Error ? error.message : String(error)),
      });
    }

    return { normalized, text };
  };

  const request = async (path: string): Promise<Record<string, unknown>> => {
    const { normalized, text } = await requestText(path);
    let parsed: unknown;

    try {
      parsed = JSON.parse(text);
    } catch {
      throw new CfApiError({
        path: normalized,
        title: 'Cloud Foundry did not return JSON.',
        detail: redactText(truncate(text.trim())),
      });
    }

    if (!isRecord(parsed)) {
      throw new CfApiError({
        path: normalized,
        title: 'Cloud Foundry returned a non-object JSON document.',
        detail: redactText(truncate(text.trim())),
      });
    }

    const apiError = readCfError(parsed, normalized);

    if (apiError) {
      throw apiError;
    }

    return parsed;
  };

  const listWithIncluded = async <T>(
    path: string,
    listOptions: { max?: number } = {}
  ): Promise<CfListResult<T>> => {
    const max = listOptions.max ?? maxResources;
    const resources: T[] = [];
    const included: Record<string, unknown[]> = {};
    const visited = new Set<string>();
    let nextPath: string | undefined = normalizeAllowedPath(path);

    while (nextPath) {
      if (visited.has(nextPath)) {
        throw new CfApiError({
          path: nextPath,
          title: 'Cloud Foundry pagination points to itself.',
          detail: 'Refusing to follow a pagination loop.',
        });
      }

      visited.add(nextPath);
      const page = await request(nextPath);
      const pageResources = Array.isArray(page.resources)
        ? page.resources.filter(isRecord)
        : undefined;

      if (!pageResources) {
        throw new CfApiError({
          path: nextPath,
          title: 'Cloud Foundry returned a list without a resources array.',
        });
      }

      resources.push(...(pageResources as T[]));

      if (isRecord(page.included)) {
        for (const [key, value] of Object.entries(page.included)) {
          if (!Array.isArray(value)) {
            continue;
          }

          const existing = included[key] ?? [];
          included[key] = existing.concat(value);
        }
      }

      if (resources.length >= max) {
        const next = readNextHref(page);

        if (resources.length > max) {
          resources.length = max;
        }

        if (next) {
          warn(
            `Stopped paginating ${path} at the safety cap of ${max} resources. ` +
              'Refine the query or raise maxResources.'
          );
        }

        break;
      }

      nextPath = readNextHref(page);
    }

    return { resources, included };
  };

  return {
    get: async <T>(path: string): Promise<T> => (await request(path)) as T,
    getText: async (path: string): Promise<string> => {
      const { normalized, text } = await requestText(path);

      try {
        const parsed: unknown = JSON.parse(text);

        if (isRecord(parsed)) {
          const apiError = readCfError(parsed, normalized);

          if (apiError) {
            throw apiError;
          }
        }
      } catch (error) {
        if (error instanceof CfApiError) {
          throw error;
        }
      }

      return redactText(text);
    },
    list: async <T>(path: string, listOptions?: { max?: number }): Promise<T[]> =>
      (await listWithIncluded<T>(path, listOptions)).resources,
    listWithIncluded,
  };
}

/** Converts a CF error body into a typed error, if the body contains one. */
export function readCfError(body: Record<string, unknown>, path: string): CfApiError | undefined {
  if (Array.isArray(body.errors)) {
    const first = body.errors.find(isRecord);
    return new CfApiError({
      path,
      code: typeof first?.code === 'number' ? first.code : undefined,
      title: typeof first?.title === 'string' ? first.title : 'Cloud Foundry returned an error.',
      detail: typeof first?.detail === 'string' ? first.detail : undefined,
    });
  }

  if (typeof body.code === 'number' && typeof body.title === 'string') {
    return new CfApiError({
      path,
      code: body.code,
      title: body.title,
      detail: typeof body.detail === 'string' ? body.detail : undefined,
    });
  }

  return undefined;
}

/** Maps common CF error titles to a concrete next action. */
export function friendlyCfError(error: CfApiError): string {
  const title = error.title ?? '';

  if (/NotAuthenticated|InvalidAuthToken|TokenExpired/i.test(title)) {
    return `Your Cloud Foundry session is not valid. Run \`cf login\` and target the correct org/space. (${title})`;
  }

  if (/ResourceNotFound|NotFound/i.test(title)) {
    return `Cloud Foundry could not find the resource at ${error.path}. Check the app, space and target. (${title})`;
  }

  if (/NotAuthorized|Forbidden|InsufficientPermissions/i.test(title)) {
    return (
      `Your Cloud Foundry user is not allowed to read ${error.path}. ` +
      `Use a SpaceDeveloper for binding details or a SpaceAuditor for summaries. (${title})`
    );
  }

  return [title, error.detail].filter(Boolean).join(': ') || error.message;
}

function readNextHref(page: Record<string, unknown>): string | undefined {
  const pagination = isRecord(page.pagination) ? page.pagination : undefined;
  const next = isRecord(pagination?.next) ? pagination.next : undefined;
  const href = typeof next?.href === 'string' ? next.href : undefined;

  if (!href) {
    return undefined;
  }

  const url = new URL(href, 'https://cf.invalid');
  return `${url.pathname}${url.search}`;
}
