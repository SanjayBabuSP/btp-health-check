import { readFileSync } from 'node:fs';
import path from 'node:path';

let cached: string | undefined;

/** Reads the installed package version without importing package.json. */
export function packageVersion(): string {
  if (cached !== undefined) {
    return cached;
  }

  try {
    const file = path.join(__dirname, '..', '..', 'package.json');
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    if (typeof parsed === 'object' && parsed !== null) {
      const version = (parsed as { version?: unknown }).version;
      cached = typeof version === 'string' ? version : '0.0.0';
    } else {
      cached = '0.0.0';
    }
  } catch {
    cached = '0.0.0';
  }

  return cached;
}
