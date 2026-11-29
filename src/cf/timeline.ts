import type { ReportFinding } from '../report/types';
import type {
  CfBuildEvidence,
  CfDeploymentEvidence,
  CfDropletEvidence,
  CfEventEvidence,
  CfLogLine,
  CfProcessStats,
  CfTaskEvidence,
} from './types';
import { finding } from './inspect/util';
import { truncate } from '../utils';

/** One event in the merged app timeline. */
export interface TimelineEntry {
  at: string;
  source: string;
  kind: string;
  summary: string;
  evidence?: Record<string, unknown>;
}

/** Inputs for the timeline builder. */
export interface TimelineInput {
  now?: Date;
  sinceHours?: number;
  events: CfEventEvidence[];
  builds: CfBuildEvidence[];
  droplets: CfDropletEvidence[];
  tasks: CfTaskEvidence[];
  processes?: CfProcessStats[];
  logs?: CfLogLine[];
  deployment?: CfDeploymentEvidence;
}

/** Result of the timeline builder. */
export interface TimelineResult {
  entries: TimelineEntry[];
  findings: ReportFinding[];
}

/** Merges audit, deploy, build, droplet, task, process and log evidence by time. */
export function createTimeline(input: TimelineInput): TimelineResult {
  const now = input.now ?? new Date();
  const sinceHours = input.sinceHours ?? 24;
  const cutoff = now.getTime() - sinceHours * 3600000;
  const entries: TimelineEntry[] = [];

  for (const event of input.events) {
    entries.push({
      at: event.createdAt,
      source: 'audit',
      kind: event.type,
      summary: event.actor ? `by ${event.actor}` : event.type,
      evidence: event.data,
    });
  }

  for (const build of input.builds) {
    if (!build.createdAt) {
      continue;
    }

    entries.push({
      at: build.createdAt,
      source: 'build',
      kind: build.state ?? 'UNKNOWN',
      summary: build.error ?? `build ${build.guid}`,
      evidence: { guid: build.guid, state: build.state, error: build.error },
    });
  }

  for (const droplet of input.droplets) {
    if (!droplet.createdAt) {
      continue;
    }

    entries.push({
      at: droplet.createdAt,
      source: 'droplet',
      kind: droplet.stack ?? 'UNKNOWN',
      summary: `droplet ${droplet.guid ?? 'unknown'}`,
      evidence: {
        stack: droplet.stack,
        buildpacks: droplet.buildpacks.map((entry) => entry.name).filter(Boolean),
      },
    });
  }

  for (const task of input.tasks) {
    if (!task.createdAt) {
      continue;
    }

    entries.push({
      at: task.createdAt,
      source: 'task',
      kind: task.state ?? 'UNKNOWN',
      summary: `${task.name ?? task.guid}${task.failureReason ? `: ${task.failureReason}` : ''}`,
      evidence: { guid: task.guid, state: task.state, failureReason: task.failureReason },
    });
  }

  for (const process of input.processes ?? []) {
    if (process.uptimeSeconds === undefined) {
      continue;
    }

    const started = new Date(now.getTime() - process.uptimeSeconds * 1000).toISOString();
    entries.push({
      at: started,
      source: 'process',
      kind: 'started',
      summary: `${process.processType ?? 'web'} instance ${process.index} started`,
      evidence: { uptimeSeconds: process.uptimeSeconds, state: process.state },
    });
  }

  if (input.deployment) {
    entries.push({
      at: input.deployment.updatedAt ?? input.deployment.createdAt ?? '',
      source: 'deployment',
      kind: input.deployment.statusReason ?? input.deployment.statusValue ?? 'UNKNOWN',
      summary: `deployment ${input.deployment.guid}`,
      evidence: {
        statusValue: input.deployment.statusValue,
        statusReason: input.deployment.statusReason,
      },
    });
  }

  for (const line of input.logs ?? []) {
    if (!line.timestamp) {
      continue;
    }

    entries.push({
      at: line.timestamp,
      source: line.sourceType,
      kind: line.stream === 'ERR' ? 'error' : 'log',
      summary: truncate(line.message, 240),
      evidence: { sourceInstance: line.sourceInstance },
    });
  }

  const filtered = entries
    .filter((entry) => {
      const time = new Date(entry.at).getTime();
      return Number.isFinite(time) && time >= cutoff;
    })
    .sort(
      (left, right) =>
        left.at.localeCompare(right.at) ||
        left.source.localeCompare(right.source) ||
        left.kind.localeCompare(right.kind)
    );
  const crashes = filtered.filter((entry) => /crash/i.test(entry.kind));
  const findings: ReportFinding[] = [];

  if (crashes.length > 0) {
    findings.push(
      finding('warn', 'cf.timeline.crashes', 'Crashes in the timeline', {
        cause: `${crashes.length} crash event(s) are in the last ${sinceHours} hours.`,
        fix: 'Compare the change events before the latest crash.',
        evidence: {
          crashes: crashes.map((entry) => ({ at: entry.at, summary: entry.summary })),
        },
        next: ['btp-health-check doctor <app>'],
      })
    );
  }

  const latestCrash = crashes.at(-1);

  if (latestCrash) {
    const crashTime = new Date(latestCrash.at).getTime();
    const changes = filtered.filter((entry) => {
      if (!/audit|build|deployment|task/i.test(entry.source)) {
        return false;
      }

      if (entry.at === latestCrash.at) {
        return false;
      }

      const time = new Date(entry.at).getTime();
      return (
        Number.isFinite(time) &&
        time <= crashTime &&
        crashTime - time <= 30 * 60000 &&
        /update|restage|start|stop|bind|unbind|deploy|build|task/i.test(entry.kind)
      );
    });

    if (changes.length > 0) {
      findings.push(
        finding('warn', 'cf.timeline.change-before-crash', 'Change before a crash', {
          cause: `${changes.length} change(s) happened within 30 minutes before the latest crash.`,
          fix: 'Correlate the change with the crash and consider rolling it back.',
          evidence: {
            crashAt: latestCrash.at,
            changes: changes.map((entry) => ({
              at: entry.at,
              source: entry.source,
              kind: entry.kind,
              summary: entry.summary,
            })),
          },
          next: ['btp-health-check cf builds <app>', 'btp-health-check cf events <app>'],
        })
      );
    }
  }

  if (filtered.length === 0) {
    findings.push(
      finding('info', 'cf.timeline.empty', 'Empty timeline', {
        cause: `No timeline entries were found in the last ${sinceHours} hours.`,
      })
    );
  }

  return { entries: filtered, findings };
}
