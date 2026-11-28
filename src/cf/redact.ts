import { isRecord, isSecretName, redactSecret, redactText } from '../utils';

export { redactText };

/**
 * Recursively redacts a value for a recorded fixture bundle. Unlike
 * `redactDeep`, it also removes credentials embedded in URLs, query strings and
 * JWT/PEM-shaped values.
 */
export function redactForBundle(value: unknown, key = ''): unknown {
  if (isSecretName(key)) {
    return redactSecret(value);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => redactForBundle(entry));
  }

  if (isRecord(value)) {
    const result: Record<string, unknown> = {};

    for (const [entryKey, entryValue] of Object.entries(value)) {
      result[entryKey] = redactForBundle(entryValue, entryKey);
    }

    return result;
  }

  if (typeof value === 'string') {
    return redactText(value);
  }

  return value;
}
