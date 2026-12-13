import type { AuditProject } from '../project';
import { projectText } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { finding, isRuntimeSource } from './util';

/** Audits health and readiness endpoints. */
export function auditAvailability(project: AuditProject): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const source = projectText(project, isRuntimeSource);
  const allText = projectText(
    project,
    (file) =>
      !file.endsWith('.md') &&
      !file.endsWith('package-lock.json') &&
      !file.endsWith('npm-shrinkwrap.json') &&
      !file.startsWith('test/') &&
      !file.startsWith('tests/') &&
      !file.startsWith('scripts/')
  );
  const customHealth = source.find((entry) =>
    /app\.(?:get|use)\s*\(\s*['"]\/health['"]|['"]\/health['"]\s*,/.test(entry.text)
  );
  const cdsVersion = parseCdsVersion(project);
  const builtInHealth =
    cdsVersion?.major !== undefined &&
    (cdsVersion.major > 7 || (cdsVersion.major === 7 && (cdsVersion.minor ?? 0) >= 8));

  if (customHealth) {
    findings.push(
      finding('availability', 'availability.health', 'pass', 'Custom health endpoint found', {
        weight: 3,
        cause: 'A /health route is registered during CAP bootstrap.',
        docs: capDocs('anonymous-ping'),
        location: { file: customHealth.file },
        confidence: 'high',
      })
    );
  } else if (builtInHealth) {
    findings.push(
      finding('availability', 'availability.health', 'pass', 'CAP provides the health endpoint', {
        weight: 3,
        cause: `@sap/cds ${project.dependencies['@sap/cds'] ?? ''} provides /health from 7.8 onward.`,
        docs: capDocs('anonymous-ping'),
        evidence: { cdsVersion },
        confidence: 'high',
      })
    );
  } else if (cdsVersion?.major === 7 && cdsVersion.minor === undefined) {
    findings.push(
      finding('availability', 'availability.health', 'warn', 'Health endpoint is not guaranteed', {
        weight: 3,
        cause: 'The @sap/cds ^7 range does not pin the 7.8 minor that provides /health.',
        fix: 'Pin @sap/cds >= 7.8 or register an anonymous /health route during bootstrap.',
        docs: capDocs('anonymous-ping'),
        next: ['Add app.get("/health", (_, res) => res.status(200).send("UP"))'],
        confidence: 'medium',
      })
    );
  } else {
    findings.push(
      finding('availability', 'availability.health', 'fail', 'No health endpoint found', {
        weight: 3,
        cause:
          'No /health route was found and the declared @sap/cds range does not guarantee the built-in endpoint.',
        fix: 'Upgrade to @sap/cds >= 7.8 or register an anonymous /health route during bootstrap.',
        docs: capDocs('anonymous-ping'),
        next: ['Add app.get("/health", (_, res) => res.status(200).send("UP"))'],
        confidence: 'medium',
      })
    );
  }

  const readiness = allText.find((entry) =>
    /\/-\/readiness|\/readiness|\/ready\b|SELECT\s+1/i.test(entry.text)
  );

  if (readiness) {
    findings.push(
      finding('availability', 'availability.readiness', 'pass', 'Readiness signal found', {
        weight: 1,
        cause: 'A readiness route or database check was found.',
        docs: capDocs('availability-checks'),
        location: { file: readiness.file },
        confidence: 'medium',
      })
    );
  } else {
    findings.push(
      finding('availability', 'availability.readiness', 'info', 'No readiness endpoint found', {
        cause:
          'An anonymous ping is the minimum; a database-backed readiness check is optional but useful.',
        docs: capDocs('availability-checks'),
        confidence: 'low',
      })
    );
  }

  return findings;
}

function parseCdsVersion(project: AuditProject): { major?: number; minor?: number } | undefined {
  const range = project.dependencies['@sap/cds'] ?? project.devDependencies['@sap/cds'];

  if (!range) {
    return undefined;
  }

  const match = range.match(/(\d+)(?:\.(\d+))?/);
  return {
    major: match?.[1] ? Number(match[1]) : undefined,
    minor: match?.[2] ? Number(match[2]) : undefined,
  };
}
