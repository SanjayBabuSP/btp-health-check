import { createHash } from 'node:crypto';

/**
 * Returns true for plain object records and false for arrays, `null` and
 * primitives. Used to validate untrusted configuration sections.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Wraps a possibly-single XML value into an array. */
export function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

/** Returns a stable, short SHA-256 prefix for a value. */
export function sha256Prefix(value: string, length = 12): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length);
}

const SECRET_PATTERN =
  /(password|passwd|secret|token|authorization|credential|clientsecret|client_secret|privatekey|private_key|certificate|keystore|apikey|api_key|jwt)/i;

/** True when a property name is likely to hold a secret. */
export function isSecretName(name: string): boolean {
  return SECRET_PATTERN.test(name);
}

/** Replaces a secret with a comparable, non-reversible marker. */
export function redactSecret(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return `‹redacted:${sha256Prefix(text)}›`;
}

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const PEM_PATTERN = /-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE)-----/;
const URL_CREDENTIALS = /(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi;
const QUERY_SECRET =
  /([?&](?:client_secret|clientsecret|password|passwd|token|access_token)=)[^&\s]+/gi;
const ASSIGNMENT_SECRET =
  /\b(client_secret|clientsecret|password|passwd|access_token|refresh_token)\s*[=:]\s*([^\s,;]+)/gi;

/** Redacts secret-looking text that can appear inside non-secret property names. */
export function redactText(text: string): string {
  if (JWT_PATTERN.test(text) || PEM_PATTERN.test(text)) {
    return redactSecret(text);
  }

  return text
    .replace(URL_CREDENTIALS, '$1‹redacted-credentials›@')
    .replace(QUERY_SECRET, '$1‹redacted›')
    .replace(ASSIGNMENT_SECRET, '$1=‹redacted›');
}

/** Recursively redacts secret-looking properties. Safe for reports and logs. */
export function redactDeep(value: unknown, key = ''): unknown {
  if (isSecretName(key)) {
    return redactSecret(value);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => redactDeep(entry));
  }

  if (isRecord(value)) {
    const result: Record<string, unknown> = {};

    for (const [entryKey, entryValue] of Object.entries(value)) {
      result[entryKey] = redactDeep(entryValue, entryKey);
    }

    return result;
  }

  return value;
}

/** Formats a byte count for human-readable reports. */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) {
    return 'unknown';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

/** Formats a ratio as a percentage with one decimal. */
export function formatPercent(ratio: number | undefined): string {
  if (ratio === undefined || !Number.isFinite(ratio)) {
    return 'unknown';
  }

  return `${(ratio * 100).toFixed(1)}%`;
}

/** Converts an unknown thrown value into a readable message. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'string') {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** Removes duplicate strings while preserving order. */
export function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

/**
 * Matches a dotted path against a pattern where `*` matches one segment and
 * `**` matches any number of segments.
 */
export function matchesPath(pattern: string, value: string): boolean {
  const patternParts = pattern.split('.');
  const valueParts = value.split('.');
  const memo = new Map<string, boolean>();

  const walk = (patternIndex: number, valueIndex: number): boolean => {
    const key = `${patternIndex}:${valueIndex}`;
    const cached = memo.get(key);

    if (cached !== undefined) {
      return cached;
    }

    let result: boolean;

    if (patternIndex === patternParts.length) {
      result = valueIndex === valueParts.length;
    } else if (patternParts[patternIndex] === '**') {
      result =
        walk(patternIndex + 1, valueIndex) ||
        (valueIndex < valueParts.length && walk(patternIndex, valueIndex + 1));
    } else if (valueIndex === valueParts.length) {
      result = false;
    } else {
      const part = patternParts[patternIndex];
      const matches = part === '*' || part === valueParts[valueIndex];
      result = matches && walk(patternIndex + 1, valueIndex + 1);
    }

    memo.set(key, result);
    return result;
  };

  return walk(0, 0);
}

/** Truncates long text for terminal reports. */
export function truncate(value: string, limit = 160): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}
