import type { AuditProject } from '../project';
import { isGitIgnored } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { finding } from './util';

const PRIVATE_FILES = ['.cdsrc-private.json', 'default-env.json', '.env'];

/** Audits repository and deployment hygiene. */
export function auditHygiene(project: AuditProject): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const privateFiles = PRIVATE_FILES.filter((file) => project.files.includes(file));
  const exposed = privateFiles.filter((file) => !isGitIgnored(project, file));

  if (exposed.length > 0) {
    findings.push(
      finding(
        'project-hygiene',
        'hygiene.private-config',
        'fail',
        'Private configuration is not ignored',
        {
          weight: 3,
          cause: `${exposed.join(', ')} exists but is not listed in .gitignore.`,
          fix: 'Add the private configuration files to .gitignore and remove any committed secrets.',
          docs: capDocs('securing-your-application'),
          evidence: { files: exposed },
          confidence: 'high',
        }
      )
    );
  } else if (privateFiles.length > 0) {
    findings.push(
      finding(
        'project-hygiene',
        'hygiene.private-config',
        'pass',
        'Private configuration is ignored',
        {
          weight: 3,
          cause: `${privateFiles.join(', ')} is ignored by git.`,
          docs: capDocs('securing-your-application'),
          evidence: { files: privateFiles },
          confidence: 'high',
        }
      )
    );
  } else {
    findings.push(
      finding(
        'project-hygiene',
        'hygiene.private-config',
        'pass',
        'No private configuration found',
        {
          weight: 3,
          cause: 'No .cdsrc-private.json, default-env.json or .env file was found.',
          docs: capDocs('securing-your-application'),
          confidence: 'medium',
        }
      )
    );
  }

  const hasTestScript = typeof project.scripts.test === 'string' && project.scripts.test.length > 0;
  const hasTests = project.testFiles.length > 0;

  if (hasTestScript && hasTests) {
    findings.push(
      finding('project-hygiene', 'hygiene.tests', 'pass', 'Tests are configured', {
        weight: 2,
        cause: `A test script and ${project.testFiles.length} test file(s) were found.`,
        docs: capDocs('best-practices'),
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('project-hygiene', 'hygiene.tests', 'warn', 'Test setup is incomplete', {
        weight: 2,
        cause: !hasTestScript
          ? 'package.json has no test script.'
          : 'No test files were found under test/ or tests/.',
        fix: 'Add @cap-js/cds-test, a test script and at least one service test.',
        docs: capDocs('best-practices'),
        next: ['npm install -D @cap-js/cds-test', 'Add a test script to package.json'],
        confidence: 'medium',
      })
    );
  }

  if (project.ciFiles.length > 0) {
    findings.push(
      finding('project-hygiene', 'hygiene.ci', 'pass', 'CI configuration found', {
        weight: 1,
        cause: `CI file(s) found: ${project.ciFiles.join(', ')}.`,
        docs: capDocs('best-practices'),
        evidence: { files: project.ciFiles },
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('project-hygiene', 'hygiene.ci', 'warn', 'No CI configuration found', {
        weight: 1,
        cause: 'No GitHub Actions, GitLab CI, Azure Pipelines or Jenkinsfile was found.',
        fix: 'Run the audit and the test suite in CI before deployment.',
        docs: capDocs('best-practices'),
        confidence: 'medium',
      })
    );
  }

  if (project.mtaFiles.length > 0) {
    findings.push(
      finding('project-hygiene', 'hygiene.mta', 'pass', 'MTA deployment descriptor found', {
        weight: 1,
        cause: `Deployment descriptor(s) found: ${project.mtaFiles.join(', ')}.`,
        docs: capDocs('deploy'),
        evidence: { files: project.mtaFiles },
        confidence: 'high',
      })
    );
  } else {
    findings.push(
      finding('project-hygiene', 'hygiene.mta', 'info', 'No MTA deployment descriptor found', {
        cause: 'This may be fine for local development or non-MTA deployments.',
        docs: capDocs('deploy'),
        confidence: 'low',
      })
    );
  }

  return findings;
}
