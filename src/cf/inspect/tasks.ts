import type { CfClient } from '../client';
import type { CfTaskEvidence } from '../types';
import type { ReportFinding } from '../../report/types';
import { redactText } from '../redact';
import { finding, readNumber, readRecord, readString } from './util';

/** Collects app tasks, newest first. */
export async function collectTasks(
  client: CfClient,
  appGuid: string,
  limit = 100
): Promise<CfTaskEvidence[]> {
  const tasks = await client.list<Record<string, unknown>>(
    `/v3/apps/${appGuid}/tasks?order_by=-created_at&per_page=${limit}`
  );

  return tasks.map((task) => {
    const result = readRecord(task, 'result');
    const command = readString(task, 'command');

    return {
      guid: readString(task, 'guid') ?? 'unknown',
      name: readString(task, 'name'),
      state: readString(task, 'state'),
      command: command ? redactText(command) : undefined,
      createdAt: readString(task, 'created_at'),
      memoryInMb: readNumber(task, 'memory_in_mb'),
      diskInMb: readNumber(task, 'disk_in_mb'),
      failureReason: readString(result, 'failure_reason'),
    };
  });
}

/** Analyses tasks for failed deployers and task pressure. */
export function analyzeTasks(tasks: CfTaskEvidence[]): ReportFinding[] {
  const findings: ReportFinding[] = [];
  const failed = tasks.filter((task) => task.state === 'FAILED');
  const running = tasks.filter((task) => /RUNNING|PENDING|CANCELING/i.test(task.state ?? ''));

  if (failed.length > 0) {
    const deployer = failed.find((task) => /deploy|migration|migrate|hdi/i.test(task.name ?? ''));

    findings.push(
      finding('fail', 'app.tasks', 'Failed app task', {
        cause: deployer
          ? `The deployer task ${deployer.name ?? deployer.guid} failed: ${deployer.failureReason ?? 'no failure reason'}.`
          : `${failed.length} task(s) failed: ${failed.map((task) => task.name ?? task.guid).join(', ')}.`,
        fix: 'Read the task output and fix the migration/deploy command before restarting the app.',
        evidence: {
          tasks: failed.map((task) => ({
            name: task.name,
            state: task.state,
            failureReason: task.failureReason,
            createdAt: task.createdAt,
          })),
        },
        next: ['btp-health-check cf logs <app> --errors', 'btp-health-check cf builds <app>'],
      })
    );
  }

  if (running.length > 0) {
    findings.push(
      finding('info', 'cf.tasks.in-progress', 'Tasks in progress', {
        cause: `${running.length} task(s) are pending or running.`,
        fix: 'Wait for the task to finish before restarting the app.',
        evidence: { tasks: running.map((task) => ({ name: task.name, state: task.state })) },
      })
    );
  }

  if (tasks.length === 0) {
    findings.push(
      finding('info', 'cf.tasks.empty', 'No tasks', {
        cause: 'No tasks were returned for the app.',
      })
    );
  }

  return findings;
}
