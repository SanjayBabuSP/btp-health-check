import type { ReportFinding } from '../report/types';
import type { TimelineEntry } from './timeline';
import type { MemoryAnalysis } from '../memory/types';
import { isRecord } from '../utils';

/** One ranked root-cause candidate produced by `doctor`. */
export interface RootCauseCandidate {
  id: string;
  title: string;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  findingIds: string[];
  cause?: string;
  fix?: string;
  evidence?: Record<string, unknown>;
}

/** Ranks findings by severity, recency, confidence and timeline correlation. */
export function rankRootCauses(
  findings: ReportFinding[],
  timeline: TimelineEntry[],
  memory?: MemoryAnalysis,
  now: Date = new Date()
): RootCauseCandidate[] {
  const actionable = findings.filter(
    (finding) => finding.status === 'fail' || finding.status === 'warn'
  );
  const grouped = new Map<string, RootCauseCandidate>();
  const hasRecentChange = findings.some(
    (finding) => finding.id === 'cf.timeline.change-before-crash'
  );
  const latestTimeline = latestEntry(timeline);

  for (const finding of actionable) {
    const score =
      (finding.status === 'fail' ? 100 : 50) +
      confidenceBonus(finding.confidence) +
      recencyBonus(latestTimestamp(finding.evidence) ?? latestTimeline, now) +
      (hasRecentChange && isCrashEvidence(finding.id) ? 40 : 0) +
      (memory !== undefined &&
      memory.verdict !== undefined &&
      memory.verdict.class !== 'no-evidence' &&
      isMemoryEvidence(finding.id)
        ? 30
        : 0);
    const existing = grouped.get(finding.id);

    if (existing) {
      existing.score = Math.max(existing.score, score);
      existing.findingIds = [...new Set([...existing.findingIds, finding.id])];
      continue;
    }

    grouped.set(finding.id, {
      id: finding.id,
      title: finding.title,
      score,
      confidence: scoreConfidence(score),
      findingIds: [finding.id],
      cause: finding.cause,
      fix: finding.fix,
      evidence: finding.evidence,
    });
  }

  return [...grouped.values()].sort(
    (left, right) => right.score - left.score || left.id.localeCompare(right.id)
  );
}

function isCrashEvidence(id: string): boolean {
  return /crash|oom|instance-health|app\.tasks/.test(id);
}

function isMemoryEvidence(id: string): boolean {
  return /oom|crash|heap|memory/.test(id);
}

function confidenceBonus(confidence: ReportFinding['confidence']): number {
  if (confidence === 'high') {
    return 20;
  }

  return confidence === 'medium' ? 10 : 0;
}

function recencyBonus(at: string | undefined, now: Date): number {
  if (!at) {
    return 0;
  }

  const age = now.getTime() - new Date(at).getTime();

  if (!Number.isFinite(age) || age < 0) {
    return 0;
  }

  if (age <= 3600000) {
    return 30;
  }

  return age <= 86400000 ? 15 : age <= 7 * 86400000 ? 5 : 0;
}

function scoreConfidence(score: number): RootCauseCandidate['confidence'] {
  if (score >= 130) {
    return 'high';
  }

  return score >= 80 ? 'medium' : 'low';
}

function latestEntry(entries: TimelineEntry[]): string | undefined {
  return entries
    .map((entry) => entry.at)
    .sort()
    .at(-1);
}

function latestTimestamp(value: unknown): string | undefined {
  const found: string[] = [];
  collectTimestamps(value, found, 0);

  return found.sort().at(-1);
}

function collectTimestamps(value: unknown, found: string[], depth: number): void {
  if (depth > 4 || value === undefined) {
    return;
  }

  if (Array.isArray(value)) {
    for (const entry of value.slice(0, 20)) {
      collectTimestamps(entry, found, depth + 1);
    }

    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, entry] of Object.entries(value)) {
    if (
      /^(?:at|lastAt|createdAt|updatedAt|crashAt|firstAt)$/i.test(key) &&
      typeof entry === 'string' &&
      /^\d{4}-\d{2}-\d{2}T/.test(entry)
    ) {
      found.push(entry);
    } else {
      collectTimestamps(entry, found, depth + 1);
    }
  }
}
