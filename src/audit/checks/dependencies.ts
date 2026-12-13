import { NODE_EOL_SOURCE, nodeEolInfo } from '../../cf/node-eol';
import { isRecord } from '../../utils';
import type { AuditProject } from '../project';
import { isGitIgnored } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { finding } from './util';

const CURRENT_CAP_MAJOR = 9;

/** Audits CAP and Node.js dependency hygiene. */
export function auditDependencies(project: AuditProject, now = new Date()): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const allDependencies = { ...project.dependencies, ...project.devDependencies };
  const cdsRange = allDependencies['@sap/cds'];
  const cdsVersion = cdsRange ? parseVersion(cdsRange) : undefined;

  if (!cdsRange) {
    findings.push(
      finding('dependencies', 'deps.cds-declared', 'fail', 'CAP runtime is not declared', {
        weight: 3,
        cause: 'package.json does not declare @sap/cds as a dependency.',
        fix: 'Add @sap/cds with a caret range, for example "^9.1.0".',
        docs: capDocs('use-caret'),
        next: ['npm install @sap/cds@^9'],
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('dependencies', 'deps.cds-declared', 'pass', 'CAP runtime is declared', {
        weight: 3,
        cause: `package.json declares @sap/cds ${cdsRange}.`,
        evidence: { range: cdsRange },
        docs: capDocs('use-caret'),
        confidence: 'high',
      })
    );
  }

  const sapPackages = Object.entries(allDependencies).filter(([name]) => name.startsWith('@sap/'));
  const pinned = sapPackages.filter(([, range]) => rangeKind(range) === 'exact');
  const tilde = sapPackages.filter(([, range]) => rangeKind(range) === 'tilde');
  const wildcard = sapPackages.filter(([, range]) => rangeKind(range) === 'wildcard');

  if (wildcard.length > 0) {
    findings.push(
      finding('dependencies', 'deps.caret', 'fail', 'Wildcard SAP dependency range', {
        weight: 2,
        cause: `Wildcard range(s) found: ${wildcard.map(([name]) => name).join(', ')}.`,
        fix: 'Pin a minimum minor version with a caret range, for example ^9.1.0.',
        docs: capDocs('use-caret'),
        evidence: { packages: wildcard.map(([name, range]) => ({ name, range })) },
        confidence: 'high',
      })
    );
  } else if (pinned.length > 0 || tilde.length > 0) {
    const packages = [...pinned, ...tilde];
    findings.push(
      finding('dependencies', 'deps.caret', 'warn', 'SAP dependencies are pinned too tightly', {
        weight: 2,
        cause: `Exact or tilde range(s) found: ${packages.map(([name]) => name).join(', ')}.`,
        fix: 'Use caret ranges for direct SAP packages so patch and minor fixes flow in.',
        docs: capDocs('use-caret'),
        evidence: { packages: packages.map(([name, range]) => ({ name, range })) },
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('dependencies', 'deps.caret', 'pass', 'SAP dependencies use open ranges', {
        weight: 2,
        cause: 'No wildcard, exact or tilde @sap/* dependency range was found.',
        evidence: { packages: sapPackages.map(([name, range]) => ({ name, range })) },
        docs: capDocs('use-caret'),
        confidence: 'high',
      })
    );
  }

  if (project.packageLock) {
    findings.push(
      finding('dependencies', 'deps.lockfile', 'pass', 'Dependency lockfile is present', {
        weight: 2,
        cause: 'A package-lock.json or npm-shrinkwrap.json file was found.',
        docs: capDocs('deploy'),
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('dependencies', 'deps.lockfile', 'warn', 'Dependency lockfile is missing', {
        weight: 2,
        cause: 'No package-lock.json or npm-shrinkwrap.json was found.',
        fix: 'Run npm install and commit the lockfile before deploying.',
        docs: capDocs('deploy'),
        next: ['npm install', 'git add package-lock.json'],
        confidence: 'high',
      })
    );
  }

  const ignoredLockfile = ['package-lock.json', 'npm-shrinkwrap.json'].filter((file) =>
    isGitIgnored(project, file)
  );

  if (ignoredLockfile.length > 0) {
    findings.push(
      finding('dependencies', 'deps.lockfile-tracked', 'warn', 'Lockfile is ignored by git', {
        weight: 1,
        cause: `${ignoredLockfile.join(', ')} is listed in .gitignore.`,
        fix: 'Commit the lockfile so deployments use the versions you tested.',
        docs: capDocs('deploy'),
        evidence: { ignored: ignoredLockfile },
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('dependencies', 'deps.lockfile-tracked', 'pass', 'Lockfile is not ignored', {
        weight: 1,
        cause: 'No lockfile ignore rule was found in .gitignore.',
        docs: capDocs('deploy'),
        confidence: 'medium',
      })
    );
  }

  if (cdsVersion?.major !== undefined) {
    if (cdsVersion.major < CURRENT_CAP_MAJOR) {
      findings.push(
        finding('dependencies', 'deps.cap-major', 'warn', 'Older CAP major', {
          weight: 2,
          cause: `@sap/cds ${cdsRange} resolves to major ${cdsVersion.major}; the current guidance uses major ${CURRENT_CAP_MAJOR}.`,
          fix: `Plan an upgrade to @sap/cds ^${CURRENT_CAP_MAJOR} and re-run the tests.`,
          docs: capDocs('upgrade'),
          evidence: { range: cdsRange, major: cdsVersion.major, currentMajor: CURRENT_CAP_MAJOR },
          next: ['npm view @sap/cds version', 'npm install @sap/cds@^9'],
          confidence: 'medium',
        })
      );
    } else {
      findings.push(
        finding('dependencies', 'deps.cap-major', 'pass', 'Current CAP major', {
          weight: 2,
          cause: `@sap/cds ${cdsRange} uses major ${cdsVersion.major}.`,
          evidence: { range: cdsRange, major: cdsVersion.major },
          docs: capDocs('upgrade'),
          confidence: 'high',
        })
      );
    }
  } else {
    findings.push(
      finding('dependencies', 'deps.cap-major', 'info', 'CAP major could not be determined', {
        cause: 'The @sap/cds range does not contain a numeric version.',
        docs: capDocs('upgrade'),
        confidence: 'low',
      })
    );
  }

  const duplicateCds = countLockedCds(project.packageLock);

  if (duplicateCds === undefined) {
    findings.push(
      finding('dependencies', 'deps.duplicate-cds', 'skip', 'Duplicate CAP check skipped', {
        cause: 'No readable package-lock.json or npm-shrinkwrap.json was found.',
        docs: capDocs('use-caret'),
        confidence: 'low',
      })
    );
  } else if (duplicateCds > 1) {
    findings.push(
      finding(
        'dependencies',
        'deps.duplicate-cds',
        'warn',
        'Multiple @sap/cds versions installed',
        {
          weight: 1,
          cause: `The lockfile contains ${duplicateCds} @sap/cds entries.`,
          fix: 'Run npm dedupe and align the CAP versions across reuse packages.',
          docs: capDocs('use-caret'),
          evidence: { count: duplicateCds },
          next: ['npm dedupe', 'npm ls @sap/cds'],
          confidence: 'medium',
        }
      )
    );
  } else {
    findings.push(
      finding(
        'dependencies',
        'deps.duplicate-cds',
        'pass',
        'One @sap/cds version in the lockfile',
        {
          weight: 1,
          cause: 'The lockfile contains at most one @sap/cds entry.',
          docs: capDocs('use-caret'),
          confidence: 'high',
        }
      )
    );
  }

  findings.push(nodeEngineFinding(project, now));
  return findings;
}

function nodeEngineFinding(project: AuditProject, now: Date): AuditFinding {
  const range = typeof project.engines?.node === 'string' ? project.engines.node : undefined;

  if (!range) {
    return finding('dependencies', 'deps.node-engine', 'warn', 'Node.js engine range is missing', {
      weight: 2,
      cause: 'package.json does not declare engines.node.',
      fix: 'Declare a supported Node.js range, for example ">=22".',
      docs: capDocs('dependencies'),
      evidence: { source: NODE_EOL_SOURCE },
      confidence: 'high',
    });
  }

  const majors = parseMajors(range);

  if (majors.length === 0) {
    return finding('dependencies', 'deps.node-engine', 'info', 'Node.js engine range is opaque', {
      cause: `engines.node "${range}" does not contain a numeric major.`,
      docs: capDocs('dependencies'),
      evidence: { range, source: NODE_EOL_SOURCE },
      confidence: 'low',
    });
  }

  const eol = majors.filter((major) => nodeEolInfo(major, now).status === 'eol');
  const near = majors.filter((major) => nodeEolInfo(major, now).status === 'near-eol');

  if (eol.length === majors.length) {
    return finding(
      'dependencies',
      'deps.node-engine',
      'fail',
      'Node.js engine range is end of life',
      {
        weight: 2,
        cause: `engines.node "${range}" only allows end-of-life major(s): ${eol.join(', ')}.`,
        fix: 'Raise the engine lower bound to Node.js 22 or later.',
        docs: capDocs('dependencies'),
        evidence: { range, majors, eol, source: NODE_EOL_SOURCE },
        confidence: 'high',
      }
    );
  }

  if (eol.length > 0) {
    return finding(
      'dependencies',
      'deps.node-engine',
      'warn',
      'Node.js engine range allows an end-of-life major',
      {
        weight: 2,
        cause: `engines.node "${range}" allows Node.js ${eol.join(', ')}.`,
        fix: 'Raise the engine lower bound to a supported Node.js major.',
        docs: capDocs('dependencies'),
        evidence: { range, majors, eol, source: NODE_EOL_SOURCE },
        confidence: 'high',
      }
    );
  }

  if (near.length > 0) {
    return finding(
      'dependencies',
      'deps.node-engine',
      'warn',
      'Node.js engine range is near end of life',
      {
        weight: 2,
        cause: `engines.node "${range}" allows Node.js ${near.join(', ')}.`,
        fix: 'Plan the Node.js upgrade before the end-of-life date.',
        docs: capDocs('dependencies'),
        evidence: { range, majors, near, source: NODE_EOL_SOURCE },
        confidence: 'high',
      }
    );
  }

  return finding('dependencies', 'deps.node-engine', 'pass', 'Node.js engine range is supported', {
    weight: 2,
    cause: `engines.node "${range}" does not allow a known end-of-life major.`,
    docs: capDocs('dependencies'),
    evidence: { range, majors, source: NODE_EOL_SOURCE },
    confidence: 'high',
  });
}

type RangeKind = 'caret' | 'tilde' | 'exact' | 'wildcard' | 'range';

function rangeKind(range: string): RangeKind {
  const value = range.trim();

  if (/^(?:\*|latest|x|X)$/.test(value)) {
    return 'wildcard';
  }

  if (value.startsWith('^')) {
    return 'caret';
  }

  if (value.startsWith('~')) {
    return 'tilde';
  }

  if (/^(?:>=|>|<=|<|=|\d+\s+-\s+|\|\|)/.test(value) || /[<>=|]/.test(value)) {
    return 'range';
  }

  return 'exact';
}

function parseVersion(range: string): { major?: number; minor?: number } {
  const match = range.match(/(\d+)(?:\.(\d+))?/);
  return {
    major: match?.[1] ? Number(match[1]) : undefined,
    minor: match?.[2] ? Number(match[2]) : undefined,
  };
}

function parseMajors(range: string): number[] {
  const majors = new Set<number>();

  for (const match of range.matchAll(/(\d{1,2})(?:\.\d+)?/g)) {
    const major = Number(match[1]);

    if (major >= 4 && major <= 99) {
      majors.add(major);
    }
  }

  return [...majors].sort((left, right) => left - right);
}

function countLockedCds(lock: Record<string, unknown> | undefined): number | undefined {
  if (!lock) {
    return undefined;
  }

  const versions = new Set<string>();

  if (isRecord(lock.packages)) {
    for (const [key, value] of Object.entries(lock.packages)) {
      if (!key.endsWith('node_modules/@sap/cds') || !isRecord(value)) {
        continue;
      }

      if (typeof value.version === 'string') {
        versions.add(value.version);
      }
    }
  }

  if (isRecord(lock.dependencies) && isRecord(lock.dependencies['@sap/cds'])) {
    const entry = lock.dependencies['@sap/cds'];

    if (isRecord(entry) && typeof entry.version === 'string') {
      versions.add(entry.version);
    }
  }

  return versions.size;
}
