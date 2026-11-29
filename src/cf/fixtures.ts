import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertAllowedCliArgs, normalizeAllowedPath } from './allowlist';
import { redactForBundle, redactText } from './redact';
import type { CfRunner, CfTargetInfo } from './types';
import { PLUGIN_NAME } from '../meta';

/** One recorded request-to-file mapping. */
export interface FixtureRequest {
  args: string[];
  path?: string;
  file: string;
}

/** The bundle index written by `cf record` and read by `--from`. */
export interface FixtureIndex {
  tool: typeof PLUGIN_NAME;
  recordedAt: string;
  app?: string;
  target?: CfTargetInfo;
  versionText?: string;
  requests: FixtureRequest[];
}

/** Reads and validates a fixture bundle index. */
export function loadFixtureIndex(dir: string): FixtureIndex {
  const file = path.join(dir, 'index.json');

  if (!existsSync(file)) {
    throw new Error(`The fixture bundle ${dir} has no index.json.`);
  }

  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as { requests?: unknown }).requests)
  ) {
    throw new Error(`The fixture bundle ${dir} has an invalid index.json.`);
  }

  return parsed as FixtureIndex;
}

/**
 * Creates a runner that replays recorded `cf version` and `cf curl` responses.
 * It never executes the CF CLI, so offline assessments cannot mutate anything.
 */
export function createFixtureRunner(dir: string): CfRunner {
  const index = loadFixtureIndex(dir);
  const byArgs = new Map<string, FixtureRequest>();
  const byPath = new Map<string, FixtureRequest>();

  for (const request of index.requests) {
    byArgs.set(request.args.join('\u0000'), request);

    if (request.path) {
      byPath.set(request.path, request);
    }
  }

  return (args: string[]): string => {
    assertAllowedCliArgs(args);

    if (args[0] === 'version') {
      return index.versionText ?? 'cf version 8.7.0+fixture';
    }

    const exact = byArgs.get(args.join('\u0000'));
    const request = exact ?? (args[0] === 'curl' && args[1] ? byPath.get(args[1]) : undefined);

    if (!request) {
      throw new Error(
        `No recorded fixture for "${args.join(' ')}" in ${dir}. ` +
          'Re-record the bundle with `btp-health-check cf record`.'
      );
    }

    return readFixtureFile(dir, request.file);
  };
}

/** Writes a redacted fixture bundle and returns the runner that produced it. */
export function createRecordingRunner(options: {
  dir: string;
  runner: CfRunner;
  app?: string;
  target?: CfTargetInfo;
  now?: Date;
}): { runner: CfRunner; finish: (overrides?: Partial<FixtureIndex>) => FixtureIndex } {
  const requestsDir = path.join(options.dir, 'requests');
  const metaDir = path.join(options.dir, 'meta');
  const requests: FixtureRequest[] = [];
  const index: FixtureIndex = {
    tool: PLUGIN_NAME,
    recordedAt: (options.now ?? new Date()).toISOString(),
    app: options.app,
    target: options.target,
    requests,
  };
  let counter = 0;

  mkdirSync(requestsDir, { recursive: true });
  mkdirSync(metaDir, { recursive: true });

  const runner: CfRunner = (args) => {
    assertAllowedCliArgs(args);

    if (args[0] === 'version') {
      const text = options.runner(args);
      const file = path.join('meta', 'cf-version.txt');
      writeFileSync(path.join(options.dir, file), text);
      index.versionText = text;
      requests.push({ args: ['version'], file });
      return text;
    }

    if (args[0] === 'logs' && args[1]) {
      const text = options.runner(args);
      const file = path.join('meta', `logs-${slug(args[1])}.txt`);
      writeFileSync(path.join(options.dir, file), redactText(text));
      requests.push({ args: ['logs', args[1], '--recent'], file });
      return text;
    }

    if (args[0] !== 'curl' || !args[1]) {
      throw new Error(
        `Refusing to record "${args.join(' ')}". Only cf version and cf curl are read-only.`
      );
    }

    const requestPath = normalizeAllowedPath(args[1]);
    const text = options.runner(['curl', requestPath]);
    const relative = path.join(
      'requests',
      `${String((counter += 1)).padStart(4, '0')}-${slug(requestPath)}`
    );

    try {
      const parsed: unknown = JSON.parse(text);
      writeFileSync(
        path.join(options.dir, `${relative}.json`),
        `${JSON.stringify(redactForBundle(parsed), null, 2)}\n`
      );
      requests.push({ args: ['curl', requestPath], path: requestPath, file: `${relative}.json` });
    } catch {
      writeFileSync(path.join(options.dir, `${relative}.txt`), redactText(text));
      requests.push({ args: ['curl', requestPath], path: requestPath, file: `${relative}.txt` });
    }

    return text;
  };

  const finish = (overrides: Partial<FixtureIndex> = {}): FixtureIndex => {
    Object.assign(index, overrides);
    writeFileSync(path.join(options.dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
    return index;
  };

  return { runner, finish };
}

function readFixtureFile(dir: string, relative: string): string {
  const full = path.resolve(dir, relative);
  const root = path.resolve(dir);

  if (full !== root && !full.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Fixture path ${relative} escapes the bundle directory.`);
  }

  if (!existsSync(full)) {
    throw new Error(`Fixture file ${relative} is missing from ${dir}.`);
  }

  return readFileSync(full, 'utf8');
}

function slug(value: string): string {
  const cleaned = value
    .replace(/^\/+/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return (cleaned || 'request').slice(0, 80);
}
