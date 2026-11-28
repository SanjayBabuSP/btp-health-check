import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { CfProjectRequirements } from './types';
import { isRecord } from '../utils';

const MTA_SERVICE_TYPES = /managed-service|existing-service|user-provided|service-instance/i;

/** Reads the service requirements declared by `mta.yaml` and `package.json`. */
export function readProjectRequirements(root: string): CfProjectRequirements {
  return {
    mtaResources: readMtaResources(path.join(root, 'mta.yaml')),
    cdsRequires: readCdsRequires(path.join(root, 'package.json')),
  };
}

/** Extracts managed, existing and user-provided resource names from `mta.yaml`. */
export function readMtaResources(file: string): string[] {
  if (!existsSync(file)) {
    return [];
  }

  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const names: string[] = [];
  let inResources = false;
  let currentName: string | undefined;
  let currentType: string | undefined;

  const flush = (): void => {
    if (currentName && currentType && MTA_SERVICE_TYPES.test(currentType)) {
      names.push(currentName);
    }

    currentName = undefined;
    currentType = undefined;
  };

  for (const line of lines) {
    if (/^resources:\s*$/.test(line)) {
      inResources = true;
      continue;
    }

    if (inResources && /^\S/.test(line)) {
      flush();
      inResources = false;
      continue;
    }

    if (!inResources) {
      continue;
    }

    const name = line.match(/^\s*-\s*name:\s*["']?([^"'\s#]+)/);

    if (name?.[1]) {
      flush();
      currentName = name[1];
      continue;
    }

    const type = line.match(/^\s+type:\s*["']?([^"'\s#]+)/);

    if (type?.[1]) {
      currentType = type[1];
    }
  }

  flush();
  return [...new Set(names)];
}

/** Reads `cds.requires` keys from a CAP `package.json`. */
export function readCdsRequires(file: string): string[] {
  if (!existsSync(file)) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }

  if (!isRecord(parsed) || !isRecord(parsed.cds) || !isRecord(parsed.cds.requires)) {
    return [];
  }

  return Object.keys(parsed.cds.requires);
}
