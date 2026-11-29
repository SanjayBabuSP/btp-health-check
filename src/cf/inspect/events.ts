import type { CfClient } from '../client';
import type { CfEventEvidence, CfLogLine, CfRunner } from '../types';
import type { ReportFinding } from '../../report/types';
import { redactDeep, truncate } from '../../utils';
import { redactText } from '../redact';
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
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const parsed = lines.map(parseLogLine);
  const filtered = sources.size
    ? parsed.filter((line) => sources.has(sourceFamily(line.sourceType).toUpperCase()))
    : parsed;

  if (options.errorsOnly === true) {
    return filtered.filter((line) => line.stream === 'ERR' || looksLikeError(line.message));
  }

  return filtered;
}

/** Analyses log lines for OOM, network, auth and log-rate problems. */
export function analyzeLogs(
  lines: CfLogLine[],
  options: { app?: string; now?: Date } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const errors = lines.filter((line) => line.stream === 'ERR' || looksLikeError(line.message));
  const text = lines.map((line) => line.message).join('\n');
  const evidence = {
    lines: lines.length,
    errors: errors.length,
    lastError: errors.at(-1)?.message ? truncate(errors.at(-1)!.message, 240) : undefined,
  };
  const next = [
    `btp-health-check cf timeline ${options.app ?? '<app>'}`,
    `btp-health-check cf events ${options.app ?? '<app>'}`,
  ];

  if (/out of memory|exit status 137|container.*memory/i.test(text)) {
    findings.push(
      finding('fail', 'logs.oom-container', 'Container out-of-memory kill', {
        cause: 'The logs contain a container OOM or exit-137 marker.',
        fix: 'Run `btp-health-check memory explain <app>` and size the container before the V8 heap.',
        evidence,
        next: [`btp-health-check memory explain ${options.app ?? '<app>'}`],
      })
    );
  }

  if (/heap out of memory|allocation failed.*heap|v8::internal/i.test(text)) {
    findings.push(
      finding('fail', 'logs.oom-v8', 'V8 heap out of memory', {
        cause: 'V8 reported a heap out-of-memory failure.',
        fix: 'Raise --max-old-space-size or find the leak; the container may still have headroom.',
        evidence,
        next: [`btp-health-check memory explain ${options.app ?? '<app>'}`],
      })
    );
  }

  if (/econnrefused/i.test(text)) {
    findings.push(
      finding('warn', 'logs.econnrefused', 'Connection refused', {
        cause: 'A TCP connection was refused.',
        fix: 'Check the destination URL, the backend port and the security groups.',
        evidence,
        next: ['btp-health-check cf security-groups', 'btp-health-check destination <name>'],
      })
    );
  }

  if (/enotfound|getaddrinfo/i.test(text)) {
    findings.push(
      finding('warn', 'logs.enotfound', 'Host name not found', {
        cause: 'A host name could not be resolved.',
        fix: 'Check the URL, DNS and the Cloud Connector virtual host.',
        evidence,
        next: ['btp-health-check destination <name>'],
      })
    );
  }

  if (/etimedout|socket hang up/i.test(text)) {
    findings.push(
      finding('warn', 'logs.etimedout', 'Network timeout', {
        cause: 'A network call timed out.',
        fix: 'Check backend latency and the destination timeout.',
        evidence,
        next: ['btp-health-check destination <name>'],
      })
    );
  }

  if (/invalid jwt|jwt expired|invalid signature|invalid_client|401 unauthori[sz]ed/i.test(text)) {
    findings.push(
      finding('warn', 'logs.xsuaa-jwt', 'Authentication failure', {
        cause: 'The logs contain a JWT or 401 authentication failure.',
        fix: 'Check the XSUAA binding, token audience and the destination authentication type.',
        evidence,
        next: ['btp-health-check destination <name>', 'btp-health-check scan .'],
      })
    );
  }

  if (/exceeded log rate limit|log rate limit/i.test(text)) {
    findings.push(
      finding('warn', 'logs.log-rate-exceeded', 'Log rate limit exceeded', {
        cause: 'The app exceeded its log rate limit; log lines were dropped.',
        fix: 'Reduce noisy logging or raise the log rate limit.',
        evidence,
      })
    );
  }

  if (errors.length > 0 && findings.length === 0) {
    findings.push(
      finding('warn', 'logs.errors', 'Error lines in recent logs', {
        cause: `${errors.length} error line(s) were found.`,
        fix: 'Read the failing lines before changing memory or instances.',
        evidence,
        next,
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

function parseLogLine(line: string): CfLogLine {
  const match = line.match(/^(\d{4}-\d{2}-\d{2}T\S+)\s+\[([^\]]+)\]\s?(.*)$/);
  const source = match?.[2] ?? 'UNKNOWN';
  const message = redactText(match?.[3] ?? line);

  return {
    timestamp: match?.[1],
    sourceType: sourceFamily(source),
    sourceInstance: source.includes('/') ? source.split('/').at(-1) : undefined,
    stream: looksLikeError(message) ? 'ERR' : 'OUT',
    message,
  };
}

function sourceFamily(source: string): string {
  const segments = source.split('/');

  if (segments[0] === 'APP' && segments[1] === 'TASK') {
    return `APP/TASK/${segments[2] ?? 'task'}`;
  }

  if (segments.length > 1) {
    return segments.slice(0, -1).join('/');
  }

  return source;
}

function looksLikeError(message: string): boolean {
  return /\b(err|error|exception|fatal|panic|fail(?:ed|ure)?|out of memory|exit status 137)\b/i.test(
    message
  );
}
