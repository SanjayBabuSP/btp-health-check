import type { CfLogLine } from '../cf/types';
import type { ReportFinding } from '../report/types';
import { finding } from '../cf/inspect/util';

/** One parsed router access-log entry. */
export interface RtrEntry {
  line: CfLogLine;
  method?: string;
  path?: string;
  status?: number;
  responseTimeSeconds?: number;
  routerError?: string;
  appIndex?: number;
}

/** Parses RTR lines; non-RTR lines are ignored. */
export function parseRtr(line: CfLogLine): RtrEntry | undefined {
  if (line.sourceType !== 'RTR') {
    return undefined;
  }

  const match = line.message.match(/^([A-Z]+)\s+(?:\S+\s+)?(\/\S*)\s+(\d{3})\s+([\d.]+)/i);
  const routerError = line.message.match(/x_cf_routererror[=:]\s*([A-Za-z0-9_.-]+)/i)?.[1];
  const appIndex = line.sourceInstance ? Number(line.sourceInstance) : undefined;

  return {
    line,
    method: match?.[1]?.toUpperCase(),
    path: match?.[2]?.split('?')[0],
    status: match?.[3] ? Number(match[3]) : undefined,
    responseTimeSeconds: match?.[4] ? Number(match[4]) : undefined,
    routerError,
    appIndex: Number.isFinite(appIndex) ? appIndex : undefined,
  };
}

/** Parses every RTR line in a log set. */
export function parseRtrLines(lines: CfLogLine[]): RtrEntry[] {
  return lines.map(parseRtr).filter((entry): entry is RtrEntry => entry !== undefined);
}

/** Analyses RTR entries for 5xx, slow responses and auth bursts. */
export function analyzeRtr(
  entries: RtrEntry[],
  options: { env?: string; now?: Date } = {}
): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const statuses = entries.filter(
    (entry): entry is RtrEntry & { status: number } => entry.status !== undefined
  );
  const fiveHundreds = statuses.filter((entry) => entry.status >= 500);
  const authFailures = statuses.filter((entry) => entry.status === 401 || entry.status === 403);

  if (fiveHundreds.length > 0) {
    const ratio = fiveHundreds.length / statuses.length;
    const paths = topValues(fiveHundreds.map((entry) => entry.path));
    const errors = topValues(
      fiveHundreds.map((entry) => entry.routerError ?? 'no x_cf_routererror')
    );

    findings.push(
      finding(
        ratio >= 0.05 || fiveHundreds.length >= 5 ? 'fail' : 'warn',
        'logs.rtr-5xx',
        'Router 5xx responses',
        {
          cause: `${fiveHundreds.length} of ${statuses.length} responses were 5xx (${(ratio * 100).toFixed(1)}%).`,
          fix: 'Check whether the app has running instances and inspect x_cf_routererror and the app logs.',
          evidence: {
            count: fiveHundreds.length,
            ratio: Number(ratio.toFixed(3)),
            paths,
            routerErrors: errors,
          },
          next: ['btp-health-check cf app <app>', 'btp-health-check cf health-check <app>'],
        }
      )
    );
  }

  const responseTimes = entries
    .map((entry) => entry.responseTimeSeconds)
    .filter((value): value is number => value !== undefined)
    .sort((left, right) => left - right);

  if (responseTimes.length > 0) {
    const p95 =
      responseTimes[
        Math.min(responseTimes.length - 1, Math.ceil(responseTimes.length * 0.95) - 1)
      ]!;
    const threshold = options.env === 'prod' ? 2 : 5;

    if (p95 > threshold) {
      findings.push(
        finding('warn', 'logs.rtr-slow', 'Slow router responses', {
          cause: `p95 response time is ${p95.toFixed(2)}s (threshold ${threshold}s).`,
          fix: 'Check backend latency, instance count and the health checks.',
          evidence: { p95, threshold, samples: responseTimes.slice(-5) },
          next: ['btp-health-check cf app <app>'],
        })
      );
    }
  }

  if (authFailures.length >= 3) {
    findings.push(
      finding('warn', 'logs.rtr-401-403', 'Authentication failure burst', {
        cause: `${authFailures.length} requests returned 401 or 403.`,
        fix: 'Check the XSUAA binding, the user token and the destination authentication type.',
        evidence: {
          count: authFailures.length,
          paths: topValues(authFailures.map((entry) => entry.path)),
        },
        next: ['btp-health-check destination <name>', 'btp-health-check cf logs <app> --errors'],
      })
    );
  }

  return findings;
}

function topValues(values: Array<string | undefined>, limit = 5): string[] {
  const counts = new Map<string, number>();

  for (const value of values) {
    if (value) {
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([value]) => value);
}
