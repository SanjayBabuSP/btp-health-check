import { CfApiError } from '../client';
import type { CfTargetInfo } from '../types';
import { PLUGIN_NAME } from '../../meta';
import { isRecord } from '../../utils';
import { redactText } from '../redact';
import { overallStatus, summarize } from '../../report/adapters';
import { packageVersion } from '../../report/version';
import type { Report, ReportFinding } from '../../report/types';

export const CF_DOCS_BASE = `https://github.com/SanjayBabuSP/${PLUGIN_NAME}/blob/main/docs/05-reference/CF_ASSESSMENT.md#`;
export const README_BASE = `https://github.com/SanjayBabuSP/${PLUGIN_NAME}#`;

export interface InspectReportOptions<T> {
  command: string;
  subject?: string;
  target: CfTargetInfo;
  data?: T;
  findings: ReportFinding[];
  warnings?: string[];
  generatedAt?: string;
}

/** Builds a CF inspector envelope with target, summary and warnings. */
export function buildInspectReport<T>(options: InspectReportOptions<T>): Report<T> {
  return {
    schemaVersion: 1,
    tool: PLUGIN_NAME,
    command: options.command,
    version: packageVersion(),
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    target: {
      apiUrl: options.target.apiUrl,
      org: options.target.org,
      space: options.target.space,
    },
    subject: options.subject,
    status: overallStatus(options.findings),
    summary: summarize(options.findings),
    findings: options.findings,
    data: options.data,
    warnings: options.warnings ?? options.target.warnings,
  };
}

/** Creates a finding with the shared defaults used by the inspect layer. */
export function finding(
  status: ReportFinding['status'],
  id: string,
  title: string,
  options: Omit<ReportFinding, 'status' | 'id' | 'title'> = {}
): ReportFinding {
  return {
    id,
    title,
    status,
    docs: `${CF_DOCS_BASE}${id}`,
    ...options,
  };
}

/** True when a CF API error is a permission failure. */
export function isPermissionError(error: unknown): boolean {
  return (
    error instanceof CfApiError &&
    /NotAuthorized|Forbidden|InsufficientPermissions/i.test(error.title ?? '')
  );
}

/** Converts a permission failure into a fail-soft skip finding. */
export function permissionFinding(error: unknown, requires: string): ReportFinding {
  const title = error instanceof CfApiError ? (error.title ?? 'Permission denied') : String(error);

  return finding('skip', 'cf.permissions', 'Permission denied', {
    cause: `Cloud Foundry returned ${title}. The check was skipped instead of failing the report.`,
    requires,
    fix: `Use a Cloud Foundry role with read access (${requires}) or target another space.`,
    evidence: { requires },
  });
}

/** Reads a string field defensively. */
export function readString(
  value: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const entry = value?.[key];
  return typeof entry === 'string' && entry.trim() ? entry.trim() : undefined;
}

/** Reads a finite number or numeric string defensively. */
export function readNumber(
  value: Record<string, unknown> | undefined,
  key: string
): number | undefined {
  const entry = value?.[key];

  if (typeof entry === 'number' && Number.isFinite(entry)) {
    return entry;
  }

  if (typeof entry === 'string' && entry.trim() && Number.isFinite(Number(entry))) {
    return Number(entry);
  }

  return undefined;
}

/** Reads a boolean field defensively. */
export function readBoolean(
  value: Record<string, unknown> | undefined,
  key: string
): boolean | undefined {
  const entry = value?.[key];
  return typeof entry === 'boolean' ? entry : undefined;
}

/** Reads a relationship GUID. */
export function readRelationshipGuid(
  value: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const relationships = isRecord(value?.relationships) ? value.relationships : undefined;
  const relationship = isRecord(relationships?.[key]) ? relationships[key] : undefined;
  const data = isRecord(relationship?.data) ? relationship.data : undefined;
  return readString(data, 'guid');
}

/** Reads a record field as a plain object. */
export function readRecord(
  value: Record<string, unknown> | undefined,
  key: string
): Record<string, unknown> | undefined {
  return isRecord(value?.[key]) ? value[key] : undefined;
}

/** Reads an array of records. */
export function readRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

/** Redacts a string field. */
export function redact(value: string | undefined): string | undefined {
  return value === undefined ? undefined : redactText(value);
}

/** Optional GET that returns undefined on 403/404. */
export async function optionalGet(
  get: (path: string) => Promise<Record<string, unknown>>,
  path: string
): Promise<Record<string, unknown> | undefined> {
  try {
    return await get(path);
  } catch (error) {
    if (error instanceof CfApiError) {
      return undefined;
    }

    throw error;
  }
}

/** Optional list that returns [] on 403/404. */
export async function optionalList<T>(
  list: (path: string) => Promise<T[]>,
  path: string
): Promise<T[]> {
  try {
    return await list(path);
  } catch (error) {
    if (error instanceof CfApiError) {
      return [];
    }

    throw error;
  }
}

/** Returns the newest ISO timestamp from a list. */
export function newest(values: Array<string | undefined>): string | undefined {
  return values
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
}

/** True when a timestamp is within the given number of hours of now. */
export function withinHours(value: string | undefined, now: Date, hours: number): boolean {
  if (!value) {
    return false;
  }

  const time = new Date(value).getTime();
  return Number.isFinite(time) && now.getTime() - time <= hours * 3600000;
}
