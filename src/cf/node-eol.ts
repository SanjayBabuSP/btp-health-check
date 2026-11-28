import eolData from './node-eol.json';
import type { CfDropletEvidence } from './types';

/** One Node.js release line and its end-of-life date. */
export interface NodeEolRelease {
  major: number;
  eol: string;
}

/** Node.js support status relative to a point in time. */
export interface NodeEolInfo {
  major?: number;
  eol?: string;
  status: 'eol' | 'near-eol' | 'supported' | 'unknown';
  daysUntilEol?: number;
}

const RELEASES: NodeEolRelease[] = eolData.releases;
const NEAR_EOL_DAYS = 180;

/** Source URL for the bundled Node.js EOL table. */
export const NODE_EOL_SOURCE = eolData.source;

/** Date on which the bundled Node.js EOL table was checked. */
export const NODE_EOL_CHECKED_AT = eolData.checkedAt;

/** Returns the support status for a Node.js major version. */
export function nodeEolInfo(major: number | undefined, now: Date = new Date()): NodeEolInfo {
  if (major === undefined) {
    return { status: 'unknown' };
  }

  const release = RELEASES.find((entry) => entry.major === major);

  if (!release) {
    return { major, status: 'unknown' };
  }

  const eolDate = new Date(`${release.eol}T00:00:00Z`);
  const daysUntilEol = Math.floor((eolDate.getTime() - now.getTime()) / 86400000);

  return {
    major,
    eol: release.eol,
    daysUntilEol,
    status: daysUntilEol < 0 ? 'eol' : daysUntilEol <= NEAR_EOL_DAYS ? 'near-eol' : 'supported',
  };
}

/** Detects the Node.js major version from env or droplet evidence. */
export function detectNodeMajor(input: {
  variables?: Record<string, string>;
  staging?: Record<string, string>;
  running?: Record<string, string>;
  droplet?: CfDropletEvidence;
}): { major?: number; source?: string; raw?: string } {
  const sources: Array<[string, Record<string, string> | undefined]> = [
    ['environment_variables', input.variables],
    ['staging_env_json', input.staging],
    ['running_env_json', input.running],
  ];

  for (const [source, values] of sources) {
    for (const key of ['NODE_VERSION', 'NODEJS_VERSION', 'NODE_MAJOR_VERSION']) {
      const raw = values?.[key];

      if (!raw) {
        continue;
      }

      const major = parseMajor(raw);

      if (major !== undefined) {
        return { major, source: `${source}.${key}`, raw };
      }
    }
  }

  for (const buildpack of input.droplet?.buildpacks ?? []) {
    const detected = buildpack.detectOutput;

    if (!detected) {
      continue;
    }

    const match = detected.match(/\bnode(?:\.js|js)?\s*v?(\d{1,2})(?:\.\d+|\b)/i);
    const major = match?.[1] ? Number(match[1]) : undefined;

    if (major !== undefined) {
      return { major, source: 'droplet.buildpacks.detect_output', raw: detected.trim() };
    }
  }

  return {};
}

function parseMajor(value: string): number | undefined {
  const match = value.trim().match(/^v?(\d{1,2})(?:\.|$)/i);
  const major = match?.[1] ? Number(match[1]) : undefined;
  return major !== undefined && major >= 4 && major <= 99 ? major : undefined;
}
