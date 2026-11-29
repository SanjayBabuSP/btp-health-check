import type { CfClient } from '../client';
import type { CfEventEvidence, CfLogLine, CfRunner } from '../types';
import type { ReportFinding } from '../../report/types';
import { redactDeep, truncate } from '../../utils';
import { redactText } from '../redact';
import { parseLogLines, looksLikeError } from '../../logs/parse';
import { classifyLogs, classificationToFinding } from '../../logs/classify';
import { parseRtrLines, analyzeRtr } from '../../logs/rtr';
import { finding, readRecord, readString, withinHours } from './util';

/** Collects audit events of every type for an app. */
export async function collectEvents(
  client: CfClient,
  appGuid: string,
  options: { types?: string[]; limit?: number } = {}
): Promise<CfEventEvidence[]> {
  const query = new URLSearchParams({
    target_guids: appGuid,
    order_by: '-created_at',
    per_page: String(options.limit ?? 100),
  });

  if (options.types && options.types.length > 0) {
    query.set('types', options.types.join(','));
  }

  const events = await client.list<Record<string, unknown>>(`/v3/audit_events?${query.toString()}`);

  return events.map((event) => {
    const actor = readRecord(event, 'actor');
    const data = readRecord(event, 'data');

    return {
      guid: readString(event, 'guid') ?? 'unknown',
      type: readString(event, 'type') ?? 'unknown',
      createdAt: readString(event, 'created_at') ?? '',
      actor: readString(actor, 'name') ?? readString(actor, 'guid'),
      data: data ? (redactDeep(data) as Record<string, unknown>) : undefined,
    };
  });
}

/** Analyses audit events for crash bursts and changes before a crash. */
export function analyzeEvents(
  events: CfEventEvidence[],
  options: { now?: Date } = {}
): ReportFinding[] {
  const now = options.now ?? new Date();
  const findings: ReportFinding[] = [];
  const crashes = events.filter((event) => /crash/i.test(event.type));
  const last24h = crashes.filter((event) => withinHours(event.createdAt, now, 24));
  const lastHour = crashes.filter((event) => withinHours(event.createdAt, now, 1));
  const latestCrash = last24h
    .map((event) => event.createdAt)
    .sort()
    .at(-1);

  if (lastHour.length >= 3) {
    findings.push(
      finding('fail', 'cf.events.crash-burst', 'Crash burst', {
        cause: `${lastHour.length} crashes were recorded in the last hour.`,
        fix: 'This is a restart loop. Fix the crash or health check before scaling.',
        evidence: {
          count: lastHour.length,
          lastAt: latestCrash,
          exitStatuses: last24h
            .map((event) => event.data?.exit_status)
            .filter((value): value is number => typeof value === 'number'),
        },
        next: ['btp-health-check cf logs <app> --errors', 'btp-health-check memory explain <app>'],
      })
    );
  } else if (last24h.length > 0) {
    findings.push(
      finding('warn', 'cf.events.crashes', 'Recent crashes', {
        cause: `${last24h.length} crash event(s) were recorded in the last 24 hours.`,
        fix: 'Read the application logs and the crash evidence.',
        evidence: {
          count: last24h.length,
          lastAt: latestCrash,
          exitStatuses: last24h
            .map((event) => event.data?.exit_status)
            .filter((value): value is number => typeof value === 'number'),
        },
        next: ['btp-health-check cf logs <app> --errors'],
      })
    );
  }

  const latestCrashTime = latestCrash ? new Date(latestCrash).getTime() : undefined;
  const changes =
    latestCrashTime === undefined
      ? []
      : events.filter((event) => {
          if (!/update|restage|start|stop|bind|unbind|deploy/i.test(event.type)) {
            return false;
          }

          const time = new Date(event.createdAt).getTime();
          return (
            Number.isFinite(time) && time <= latestCrashTime && latestCrashTime - time <= 30 * 60000
          );
        });

  if (changes.length > 0) {
    findings.push(
      finding('warn', 'cf.events.recent-change', 'Change before a crash', {
        cause: `${changes.length} change event(s) happened within 30 minutes before the latest crash.`,
        fix: 'Compare the change (env, binding or deployment) with the crash time.',
        evidence: {
          changes: changes.map((event) => ({
            type: event.type,
            at: event.createdAt,
            actor: event.actor,
          })),
          crashAt: latestCrash,
        },
        next: ['btp-health-check cf timeline <app>', 'btp-health-check cf builds <app>'],
      })
    );
  }

  if (events.length === 0) {
    findings.push(
      finding('info', 'cf.events.empty', 'No audit events', {
        cause: 'No audit events were returned for the app.',
      })
    );
  }

  return findings;
}

/** Reads and parses `cf logs <app> --recent` without a shell. */
export function collectLogs(
  runner: CfRunner,
  app: string,
  options: { errorsOnly?: boolean; sources?: string[] } = {}
): CfLogLine[] {
  const text = redactText(runner(['logs', app, '--recent']));
  const sources = new Set((options.sources ?? []).map((source) => source.toUpperCase()));
  const parsed = parseLogLines(text);
  const filtered = sources.size
    ? parsed.filter((line) => matchesSource(line.sourceType, sources))
    : parsed;

  if (options.errorsOnly === true) {
    return filtered.filter((line) => line.stream === 'ERR' || looksLikeError(line.message));
  }

  return filtered;
}

/** Analyses log lines for OOM, network, auth and log-rate problems. */
export function analyzeLogs(
  lines: CfLogLine[],
  options: { app?: string; now?: Date; env?: string } = {}
): ReportFinding[] {
  const classifications = classifyLogs(lines);
  const findings = classifications.map(classificationToFinding);
  findings.push(...analyzeRtr(parseRtrLines(lines), { env: options.env, now: options.now }));
  const errors = lines.filter((line) => line.stream === 'ERR' || looksLikeError(line.message));

  if (classifications.length === 0 && errors.length > 0) {
    findings.push(
      finding('warn', 'logs.errors', 'Error lines in recent logs', {
        cause: `${errors.length} error line(s) were found.`,
        fix: 'Read the failing lines before changing memory or instances.',
        evidence: {
          lines: lines.length,
          errors: errors.length,
          lastError: errors.at(-1)?.message ? truncate(errors.at(-1)!.message, 240) : undefined,
        },
        next: [
          `btp-health-check cf timeline ${options.app ?? '<app>'}`,
          `btp-health-check cf events ${options.app ?? '<app>'}`,
        ],
      })
    );
  }

  if (lines.length === 0) {
    findings.push(
      finding('info', 'cf.logs.empty', 'No recent log lines', {
        cause: '`cf logs --recent` returned no lines.',
      })
    );
  }

  return findings;
}

function matchesSource(source: string, sources: Set<string>): boolean {
  const family = source.toUpperCase();
  return [...sources].some((entry) => family === entry || family.startsWith(`${entry}/`));
}
