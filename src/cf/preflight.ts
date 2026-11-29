import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertValidResourceName } from './allowlist';
import { cfCliRunner, type CfClient } from './client';
import type { CfRunner, CfTargetInfo } from './types';
import { isRecord, redactText } from '../utils';

/** Raw fields read from `$CF_HOME/.cf/config.json`. */
export interface CfConfig {
  target?: string;
  org?: string;
  space?: string;
  accessToken?: string;
}

/** Result of the read-only preflight. */
export interface CfPreflightResult {
  target: CfTargetInfo;
  cliVersion?: string;
  apiVersion?: string;
}

/** Options for the preflight. */
export interface CfPreflightOptions {
  client: CfClient;
  runner?: CfRunner;
  env?: NodeJS.ProcessEnv;
  now?: Date;
  homeDir?: string;
  spaceName?: string;
  requireTarget?: boolean;
  tokenWarningSeconds?: number;
}

/** Runs the CF CLI/version and target checks before any assessment call. */
export async function runPreflight(options: CfPreflightOptions): Promise<CfPreflightResult> {
  if (options.spaceName !== undefined) {
    assertValidResourceName(options.spaceName, 'space name');
  }

  const runner = options.runner ?? cfCliRunner;
  const now = options.now ?? new Date();
  const warnings: string[] = [];
  let cliVersion: string;

  try {
    cliVersion = runner(['version']).trim();
  } catch (error) {
    throw new Error(
      'The Cloud Foundry CLI is not available. Install CF CLI v8 or later and run `cf login`. ' +
        (error instanceof Error ? `(${error.message})` : '')
    );
  }

  const major = parseCfVersion(cliVersion);

  if (major === undefined || major < 8) {
    throw new Error(
      `The Cloud Foundry CLI v8 or later is required; found "${cliVersion || 'unknown'}". ` +
        'Upgrade the cf CLI before using the Cloud Foundry assessments.'
    );
  }

  const config = readCfConfig(options);
  const info = await options.client.get<Record<string, unknown>>('/v3/info');
  const expires = decodeTokenExpiry(config.accessToken);
  const warningSeconds = options.tokenWarningSeconds ?? 300;

  if (expires) {
    const seconds = Math.floor((expires.getTime() - now.getTime()) / 1000);

    if (seconds <= 0) {
      warnings.push('The CF access token has expired. Run `cf login` again.');
    } else if (seconds < warningSeconds) {
      warnings.push(`The CF access token expires in ${seconds} seconds. Run \`cf login\` soon.`);
    }
  }

  const target: CfTargetInfo = {
    apiUrl: redactOptional(config.target ?? (options.env ?? process.env).CF_API_URL),
    org: config.org,
    space: options.spaceName ?? config.space,
    tokenExpiresAt: expires?.toISOString(),
    tokenExpiresInSeconds: expires
      ? Math.floor((expires.getTime() - now.getTime()) / 1000)
      : undefined,
    warnings,
  };

  target.organizationGuid = await resolveOrganizationGuid(options.client, target.org, warnings);
  target.spaceGuid = await resolveSpaceGuid(
    options.client,
    target.space,
    target.organizationGuid,
    warnings
  );

  if (options.requireTarget === true && (!target.org || !target.space)) {
    warnings.push(
      'No organization/space is targeted. Run `cf target -o <org> -s <space>` so names resolve unambiguously.'
    );
  }

  return {
    target,
    cliVersion,
    apiVersion: typeof info.version === 'string' ? info.version : undefined,
  };
}

/** Reads the CF CLI config without exposing the access token. */
export function readCfConfig(
  options: {
    env?: NodeJS.ProcessEnv;
    homeDir?: string;
  } = {}
): CfConfig {
  const env = options.env ?? process.env;
  const cfHome = options.homeDir ?? env.CF_HOME ?? path.join(os.homedir(), '.cf');
  const file = path.join(cfHome, 'config.json');

  if (!existsSync(file)) {
    return {};
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }

  if (!isRecord(parsed)) {
    return {};
  }

  const organization = isRecord(parsed.OrganizationFields) ? parsed.OrganizationFields : undefined;
  const space = isRecord(parsed.SpaceFields) ? parsed.SpaceFields : undefined;

  return {
    target: readString(parsed.Target),
    org: readString(organization?.Name),
    space: readString(space?.Name),
    accessToken: readString(parsed.AccessToken),
  };
}

/** Extracts the CLI major version from `cf version` output. */
export function parseCfVersion(text: string): number | undefined {
  const match = text.match(/\bcf version\s+(\d+)\./i) ?? text.match(/\bversion\s+(\d+)\./i);
  return match?.[1] ? Number(match[1]) : undefined;
}

/** Decodes the JWT expiry without logging or returning the token itself. */
export function decodeTokenExpiry(token: string | undefined): Date | undefined {
  if (!token) {
    return undefined;
  }

  const compact = token.replace(/^bearer\s+/i, '').trim();
  const payload = compact.split('.')[1];

  if (!payload) {
    return undefined;
  }

  try {
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const decoded: unknown = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));

    if (!isRecord(decoded) || typeof decoded.exp !== 'number') {
      return undefined;
    }

    const expires = new Date(decoded.exp * 1000);
    return Number.isNaN(expires.getTime()) ? undefined : expires;
  } catch {
    return undefined;
  }
}

async function resolveOrganizationGuid(
  client: CfClient,
  org: string | undefined,
  warnings: string[]
): Promise<string | undefined> {
  if (!org) {
    return undefined;
  }

  try {
    const organizations = await client.list<Record<string, unknown>>(
      `/v3/organizations?names=${encodeURIComponent(org)}&per_page=2`
    );
    const guid = organizations[0]?.guid;

    if (typeof guid === 'string') {
      return guid;
    }

    warnings.push(`The organization "${org}" was not found. Check the target.`);
  } catch (error) {
    warnings.push(`Could not resolve the organization "${org}": ${message(error)}`);
  }

  return undefined;
}

async function resolveSpaceGuid(
  client: CfClient,
  space: string | undefined,
  organizationGuid: string | undefined,
  warnings: string[]
): Promise<string | undefined> {
  if (!space) {
    return undefined;
  }

  const query = new URLSearchParams({ names: space, per_page: '2' });

  if (organizationGuid) {
    query.set('organization_guids', organizationGuid);
  }

  try {
    const spaces = await client.list<Record<string, unknown>>(`/v3/spaces?${query.toString()}`);
    const guid = spaces[0]?.guid;

    if (typeof guid === 'string') {
      return guid;
    }

    warnings.push(`The space "${space}" was not found. Check the target.`);
  } catch (error) {
    warnings.push(`Could not resolve the space "${space}": ${message(error)}`);
  }

  return undefined;
}

function redactOptional(value: string | undefined): string | undefined {
  return value === undefined ? undefined : redactText(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
