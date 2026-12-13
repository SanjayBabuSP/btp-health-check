import type { AuditProject } from '../project';
import { projectText } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { finding, isRuntimeSource, lineOf } from './util';

/** Audits the error-handling guidance from the CAP best practices. */
export function auditErrors(project: AuditProject): AuditFinding[] {
  const source = projectText(project, isRuntimeSource);
  const findings: AuditFinding[] = [];
  const crashHandler = findMatch(
    source,
    /process\.on\s*\(\s*['"](?:uncaughtException|unhandledRejection)['"]/
  );

  if (crashHandler) {
    findings.push(
      finding(
        'error-handling',
        'errors.crash-handler',
        'warn',
        'Unexpected errors are intercepted',
        {
          weight: 3,
          cause: 'A process-level uncaughtException or unhandledRejection handler was found.',
          fix: 'Let unexpected errors crash the process; CAP and the platform restart it safely.',
          docs: capDocs('let-it-crash'),
          location: crashHandler.location,
          confidence: 'medium',
        }
      )
    );
  } else {
    findings.push(
      finding(
        'error-handling',
        'errors.crash-handler',
        'pass',
        'Unexpected errors are not swallowed',
        {
          weight: 3,
          cause: 'No process-level uncaughtException or unhandledRejection handler was found.',
          docs: capDocs('let-it-crash'),
          confidence: 'high',
        }
      )
    );
  }

  const emptyCatch = findMatch(source, /catch\s*(?:\([^)]*\))?\s*\{\s*\}/);
  const swallowedCatch = findMatch(
    source,
    /catch\s*\([^)]*\)\s*\{\s*console\.(?:log|error|warn)\s*\([^)]*\)\s*;?\s*\}/
  );

  if (emptyCatch) {
    findings.push(
      finding('error-handling', 'errors.empty-catch', 'warn', 'Empty catch block found', {
        weight: 2,
        cause: 'An error is caught and discarded without logging or rethrowing.',
        fix: 'Remove the catch block, or augment and rethrow the original error.',
        docs: capDocs('let-it-crash'),
        location: emptyCatch.location,
        confidence: 'high',
      })
    );
  } else if (swallowedCatch) {
    findings.push(
      finding(
        'error-handling',
        'errors.swallowed-catch',
        'warn',
        'Catch block only logs the error',
        {
          weight: 2,
          cause: 'An error is caught and logged but execution continues.',
          fix: 'Only handle expected operational errors; rethrow or let unexpected errors crash.',
          docs: capDocs('let-it-crash'),
          location: swallowedCatch.location,
          confidence: 'medium',
        }
      )
    );
  } else {
    findings.push(
      finding('error-handling', 'errors.empty-catch', 'pass', 'No empty or log-only catch block', {
        weight: 2,
        cause: 'No empty catch block or catch block that only logs was found.',
        docs: capDocs('let-it-crash'),
        confidence: 'medium',
      })
    );
  }

  const lostOrigin = findMatch(source, /throw\s+new\s+Error\s*\(\s*[^)]*\.message/);

  if (lostOrigin) {
    findings.push(
      finding('error-handling', 'errors.origin', 'warn', 'Error origin may be lost', {
        weight: 2,
        cause: 'A new Error is created from an existing error message.',
        fix: 'Augment the original error and rethrow it instead of replacing it.',
        docs: capDocs('dont-hide-origins-of-errors'),
        location: lostOrigin.location,
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('error-handling', 'errors.origin', 'pass', 'Error origins are preserved', {
        weight: 2,
        cause: 'No throw new Error(...message) pattern was found.',
        docs: capDocs('dont-hide-origins-of-errors'),
        confidence: 'medium',
      })
    );
  }

  return findings;
}

function findMatch(
  entries: Array<{ file: string; text: string }>,
  pattern: RegExp
): { location: { file: string; line: number } } | undefined {
  for (const entry of entries) {
    const match = pattern.exec(entry.text);

    if (match?.index !== undefined) {
      return { location: { file: entry.file, line: lineOf(entry.text, match.index) } };
    }
  }

  return undefined;
}
