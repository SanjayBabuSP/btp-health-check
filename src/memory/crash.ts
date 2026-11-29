import type { CrashClass, CrashClassification, CrashEventEvidence } from './types';
import { redactText, truncate } from '../utils';

export const V8_HEAP_LINE =
  /FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory/;
const V8_HEAP_ANY = /JavaScript heap out of memory|Reached heap limit/i;
export const CONTAINER_137_LINE = /\b(?:Exited with status|exit status)\s+137\b/i;
const CONTAINER_134_LINE = /\b(?:Exited with status|exit status)\s+134\b/i;
export const EXIT_STATUS_137 = /["']?exit_status["']?\s*[=:]\s*137\b/;
const EXIT_STATUS_134 = /["']?exit_status["']?\s*[=:]\s*134\b/;
const OUT_OF_MEMORY = /\bout of memory\b/i;
const HEALTH_CHECK = /health.?check|failed to (?:start )?accept(?:ing)? connections/i;
const APP_ERROR_LINE =
  /\bERR\b|\bapp crashed\b|\breason\s*:\s*CRASHED\b|\bapp instance exited with guid\b/i;

/** Classifies structured crash events without scanning unrelated identifiers. */
export function classifyCrashEvents(events: CrashEventEvidence[]): CrashClassification[] {
  const byClass = new Map<CrashClass, CrashClassification>();

  for (const event of events) {
    const crashClass = classifyEvent(event);
    const evidence = describeEvent(event);
    const existing = byClass.get(crashClass);

    if (existing) {
      existing.count += 1;
      existing.evidence.push(evidence);
      existing.lastAt = latest(existing.lastAt, event.createdAt);
    } else {
      byClass.set(crashClass, {
        class: crashClass,
        count: 1,
        lastAt: event.createdAt,
        evidence: [evidence],
      });
    }
  }

  return sortClassifications([...byClass.values()]);
}

/** Classifies anchored log lines. This is the only text parser in the tool. */
export function classifyCrashLogs(text: string): CrashClassification[] {
  const byClass = new Map<CrashClass, CrashClassification>();

  for (const line of text.split(/\r?\n/)) {
    const crashClass = classifyLogLine(line);

    if (crashClass === undefined) {
      continue;
    }

    const evidence = truncate(redactText(line.trim()), 240);
    const existing = byClass.get(crashClass);

    if (existing) {
      existing.count += 1;
      existing.evidence.push(evidence);
    } else {
      byClass.set(crashClass, { class: crashClass, count: 1, evidence: [evidence] });
    }
  }

  return sortClassifications([...byClass.values()]);
}

/** Merges classifications that came from different evidence sources. */
export function mergeClassifications(...groups: CrashClassification[][]): CrashClassification[] {
  const byClass = new Map<CrashClass, CrashClassification>();

  for (const group of groups) {
    for (const entry of group) {
      const existing = byClass.get(entry.class);

      if (existing) {
        existing.count += entry.count;
        existing.lastAt = latest(existing.lastAt, entry.lastAt);
        existing.evidence.push(...entry.evidence);
      } else {
        byClass.set(entry.class, { ...entry, evidence: [...entry.evidence] });
      }
    }
  }

  for (const entry of byClass.values()) {
    entry.evidence = entry.evidence.slice(0, 10);
  }

  return sortClassifications([...byClass.values()]);
}

function classifyEvent(event: CrashEventEvidence): CrashClass {
  if (event.exitStatus === 137) {
    return 'container-oom';
  }

  if (event.exitStatus === 134) {
    return 'v8-heap-oom';
  }

  const text = `${event.reason ?? ''} ${event.exitDescription ?? ''}`.trim();

  if (V8_HEAP_ANY.test(text)) {
    return 'v8-heap-oom';
  }

  if (OUT_OF_MEMORY.test(text)) {
    return 'container-oom';
  }

  if (HEALTH_CHECK.test(text)) {
    return 'health-check-failure';
  }

  if (typeof event.exitStatus === 'number' && event.exitStatus !== 0) {
    return 'app-error';
  }

  if (/crash/i.test(event.reason ?? '') || /crash/i.test(event.type ?? '')) {
    return 'app-error';
  }

  return 'unknown';
}

function classifyLogLine(line: string): CrashClass | undefined {
  if (V8_HEAP_LINE.test(line) || V8_HEAP_ANY.test(line)) {
    return 'v8-heap-oom';
  }

  if (CONTAINER_137_LINE.test(line) || EXIT_STATUS_137.test(line)) {
    return 'container-oom';
  }

  if (CONTAINER_134_LINE.test(line) || EXIT_STATUS_134.test(line)) {
    return 'v8-heap-oom';
  }

  if (OUT_OF_MEMORY.test(line)) {
    return 'container-oom';
  }

  if (APP_ERROR_LINE.test(line)) {
    return 'app-error';
  }

  return undefined;
}

function describeEvent(event: CrashEventEvidence): string {
  const parts = [
    event.createdAt,
    event.reason,
    event.exitStatus !== undefined ? `exit ${event.exitStatus}` : undefined,
    event.exitDescription,
  ].filter(Boolean);

  return truncate(redactText(parts.join(' · ')), 240);
}

function sortClassifications(entries: CrashClassification[]): CrashClassification[] {
  return entries.sort((left, right) => {
    if (right.count !== left.count) {
      return right.count - left.count;
    }

    return (right.lastAt ?? '').localeCompare(left.lastAt ?? '');
  });
}

function latest(left: string | undefined, right: string | undefined): string | undefined {
  if (!left) {
    return right;
  }

  if (!right) {
    return left;
  }

  return right.localeCompare(left) > 0 ? right : left;
}
