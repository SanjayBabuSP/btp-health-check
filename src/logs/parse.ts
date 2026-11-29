import type { CfLogLine } from '../cf/types';
import { redactText } from '../cf/redact';

const LINE = /^(\d{4}-\d{2}-\d{2}T\S+)\s+\[([^\]]+)\]\s?(.*)$/;

/** Parses one `cf logs --recent` line into structured evidence. */
export function parseLogLine(line: string): CfLogLine {
  const match = line.match(LINE);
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

/** Parses a `cf logs --recent` response, keeping unparseable lines. */
export function parseLogLines(text: string): CfLogLine[] {
  return redactText(text)
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map(parseLogLine);
}

/** Returns the source family (`RTR`, `APP/PROC/WEB`, `APP/TASK/<name>`, …). */
export function sourceFamily(source: string): string {
  const segments = source.split('/');

  if (segments[0] === 'APP' && segments[1] === 'TASK') {
    return `APP/TASK/${segments[2] ?? 'task'}`;
  }

  if (segments.length > 1) {
    return segments.slice(0, -1).join('/');
  }

  return source;
}

/** True when a message looks like an error line. */
export function looksLikeError(message: string): boolean {
  return /\b(err|error|exception|fatal|panic|fail(?:ed|ure)?|out of memory|exit status 137)\b/i.test(
    message
  );
}
