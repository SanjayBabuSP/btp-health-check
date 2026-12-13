import type { AuditProject } from '../project';
import { projectText } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { escapeRegExp, finding, lineOf } from './util';

/** Audits timestamps, Decimal/Int64 handling and custom $count support. */
export function auditData(project: AuditProject): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const source = projectText(project, (file) => /\.(?:c|m)?[jt]s$/i.test(file));
  const serviceSource = source.filter(
    (entry) => entry.file.startsWith('srv/') || entry.file.startsWith('lib/')
  );
  const cds = projectText(project, (file) => file.endsWith('.cds'));
  const decimalFields = readDecimalFields(cds);
  const newDate = findMatch(
    source.filter((entry) => entry.file.startsWith('srv/')),
    /new\s+Date\s*\(/
  );
  const requestTimestamp = findMatch(source, /req\.timestamp/);

  if (newDate && !requestTimestamp) {
    findings.push(
      finding('data-correctness', 'data.timestamps', 'info', 'Consider req.timestamp', {
        cause: 'A handler under srv/ creates new Date() instead of using req.timestamp.',
        fix: 'Use req.timestamp for request-consistent managed timestamps.',
        docs: capDocs('timestamps'),
        location: newDate.location,
        confidence: 'low',
      })
    );
  } else {
    findings.push(
      finding('data-correctness', 'data.timestamps', 'pass', 'Timestamp handling is consistent', {
        cause: requestTimestamp
          ? 'req.timestamp is used in the service code.'
          : 'No new Date() usage was found under srv/.',
        docs: capDocs('timestamps'),
        location: requestTimestamp?.location,
        confidence: 'medium',
      })
    );
  }

  if (decimalFields.length === 0) {
    findings.push(
      finding('data-correctness', 'data.decimal-int64', 'skip', 'No Decimal or Int64 fields', {
        cause: 'No Decimal or Int64 properties were found in the CDS model.',
        docs: capDocs('decimals-int64'),
        confidence: 'high',
      })
    );
  } else {
    const risky = findDecimalArithmetic(serviceSource, decimalFields);

    if (risky) {
      findings.push(
        finding(
          'data-correctness',
          'data.decimal-int64',
          'warn',
          'Decimal or Int64 arithmetic in JavaScript',
          {
            weight: 2,
            cause: `JavaScript arithmetic or Number() conversion touches ${risky.fields.join(', ')}.`,
            fix: 'Do Decimal/Int64 arithmetic in the database, for example UPDATE(...).set("stock = stock + 1").',
            docs: capDocs('decimals-int64'),
            location: risky.location,
            evidence: { fields: risky.fields },
            confidence: 'medium',
          }
        )
      );
    } else {
      findings.push(
        finding(
          'data-correctness',
          'data.decimal-int64',
          'pass',
          'Decimal and Int64 stay in the database',
          {
            weight: 2,
            cause: `No JavaScript arithmetic was found for ${decimalFields.join(', ')}.`,
            docs: capDocs('decimals-int64'),
            evidence: { fields: decimalFields },
            confidence: 'medium',
          }
        )
      );
    }
  }

  const readHandlers = findReadHandlers(serviceSource);
  const unsupported = readHandlers.filter(
    (handler) => !/\$count|SELECT\.count|req\.query\.SELECT\.count|next\s*\(/.test(handler.body)
  );

  if (readHandlers.length === 0) {
    findings.push(
      finding('data-correctness', 'data.custom-count', 'info', 'No custom READ handler found', {
        cause: 'No custom READ handler needs $count handling.',
        docs: capDocs('custom-count'),
        confidence: 'high',
      })
    );
  } else if (unsupported.length > 0) {
    findings.push(
      finding(
        'data-correctness',
        'data.custom-count',
        'warn',
        'Custom READ handler may ignore $count',
        {
          weight: 2,
          cause: `${unsupported.length} custom READ handler(s) do not mention $count and do not call next().`,
          fix: 'Handle /$count and $count=true in custom READ handlers, or delegate to next().',
          docs: capDocs('custom-count'),
          location: unsupported[0]?.location,
          evidence: { handlers: unsupported.map((handler) => handler.location) },
          confidence: 'medium',
        }
      )
    );
  } else {
    findings.push(
      finding(
        'data-correctness',
        'data.custom-count',
        'pass',
        'Custom READ handlers support $count',
        {
          weight: 2,
          cause: 'Every custom READ handler mentions $count or delegates with next().',
          docs: capDocs('custom-count'),
          confidence: 'medium',
        }
      )
    );
  }

  return findings;
}

function readDecimalFields(cds: Array<{ file: string; text: string }>): string[] {
  const fields = new Set<string>();

  for (const entry of cds) {
    for (const match of entry.text.matchAll(/\b([A-Za-z_]\w*)\s*:\s*(?:Decimal|Int64)\b/g)) {
      if (match[1]) {
        fields.add(match[1]);
      }
    }
  }

  return [...fields].sort();
}

function findDecimalArithmetic(
  source: Array<{ file: string; text: string }>,
  fields: string[]
): { fields: string[]; location: { file: string; line: number } } | undefined {
  for (const entry of source) {
    for (const field of fields) {
      const name = escapeRegExp(field);
      const pattern = new RegExp(
        `(?:\\bNumber\\s*\\([^)]*\\b${name}\\b|\\b(?:parseInt|parseFloat)\\s*\\([^)]*\\b${name}\\b|\\b${name}\\b\\s*[+\\-*/]|[+\\-*/]\\s*\\b${name}\\b)`
      );
      const match = pattern.exec(entry.text);

      if (match?.index !== undefined) {
        return {
          fields,
          location: { file: entry.file, line: lineOf(entry.text, match.index) },
        };
      }
    }
  }

  return undefined;
}

interface ReadHandler {
  body: string;
  location: { file: string; line: number };
}

function findReadHandlers(source: Array<{ file: string; text: string }>): ReadHandler[] {
  const handlers: ReadHandler[] = [];

  for (const entry of source) {
    for (const match of entry.text.matchAll(/\.on\s*\(\s*['"]READ['"]/g)) {
      const start = entry.text.indexOf('{', match.index);

      if (start < 0) {
        continue;
      }

      const end = matchingBrace(entry.text, start);

      if (end < 0) {
        continue;
      }

      handlers.push({
        body: entry.text.slice(start + 1, end),
        location: { file: entry.file, line: lineOf(entry.text, match.index) },
      });
    }
  }

  return handlers;
}

function matchingBrace(text: string, start: number): number {
  let depth = 0;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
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
