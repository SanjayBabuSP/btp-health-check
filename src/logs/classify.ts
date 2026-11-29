import type { CfLogLine } from '../cf/types';
import type { ReportFinding } from '../report/types';
import { explainError } from '../destination/knowledge';
import { truncate } from '../utils';
import { finding } from '../cf/inspect/util';

/** One declarative log-classification rule. */
export interface LogRule {
  id: string;
  title: string;
  pattern: RegExp;
  status: ReportFinding['status'];
  cause: string;
  fix: string;
  next?: string[];
  knowledge?: boolean;
}

/** One rule and the lines that matched it. */
export interface LogClassification {
  rule: LogRule;
  count: number;
  samples: string[];
}

/** Community-extensible rules for common BTP, CAP and Cloud Foundry failures. */
export const LOG_RULES: readonly LogRule[] = Object.freeze([
  {
    id: 'logs.oom-container',
    title: 'Container out-of-memory kill',
    pattern:
      /^(?!.*(?:JavaScript heap out of memory|heap out of memory|heap limit)).*(?:\bout of memory\b|exit status\s+137|Exited with status\s+137)/i,
    status: 'fail',
    cause: 'The container hit its memory quota or was killed with exit status 137.',
    fix: 'Run `btp-health-check memory explain <app>` and size the container before the V8 heap.',
    next: ['btp-health-check memory explain <app>', 'btp-health-check cf events <app>'],
  },
  {
    id: 'logs.oom-v8',
    title: 'V8 heap out of memory',
    pattern: /FATAL ERROR: Reached heap limit|JavaScript heap out of memory|heap out of memory/i,
    status: 'fail',
    cause: 'V8 reached its old-space limit.',
    fix: 'Raise --max-old-space-size or find the leak; the container may still have headroom.',
    next: ['btp-health-check memory explain <app>', 'btp-health-check memory suggest <app>'],
  },
  {
    id: 'logs.module-not-found',
    title: 'Module not found',
    pattern: /^.*Cannot find module ['"][^'"]+['"]/i,
    status: 'warn',
    cause: 'A required Node.js module is missing from the deployed package.',
    fix: 'Check package.json dependencies, the buildpack install step and the deployment package.',
    next: ['btp-health-check cf builds <app>', 'btp-health-check cf logs <app> --errors'],
  },
  {
    id: 'logs.port-binding',
    title: 'Port binding or health-check failure',
    pattern:
      /failed to accept connections|port .*already in use|health check.*(?:timed out|failed)/i,
    status: 'warn',
    cause: 'The app did not bind the port or failed its health check.',
    fix: 'Bind to process.env.PORT and expose the CAP /health endpoint.',
    next: ['btp-health-check cf health-check <app>'],
  },
  {
    id: 'logs.econnrefused',
    title: 'Connection refused',
    pattern: /^.*ECONNREFUSED/i,
    status: 'warn',
    cause: 'A TCP connection was refused.',
    fix: 'Check the destination URL, backend port and security groups.',
    next: ['btp-health-check cf security-groups', 'btp-health-check destination <name>'],
  },
  {
    id: 'logs.enotfound',
    title: 'Host name not found',
    pattern: /^.*(?:ENOTFOUND|getaddrinfo)/i,
    status: 'warn',
    cause: 'A host name could not be resolved.',
    fix: 'Check the URL, DNS and the Cloud Connector virtual host.',
    next: ['btp-health-check destination <name>'],
  },
  {
    id: 'logs.etimedout',
    title: 'Network timeout',
    pattern: /^.*(?:ETIMEDOUT|socket hang up)/i,
    status: 'warn',
    cause: 'A network call timed out or the socket was closed.',
    fix: 'Check backend latency and the destination timeout.',
    next: ['btp-health-check destination <name>'],
  },
  {
    id: 'logs.tls',
    title: 'TLS certificate error',
    pattern:
      /self signed certificate|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|DEPTH_ZERO_SELF_SIGNED_CERT/i,
    status: 'warn',
    cause: 'The TLS handshake could not validate the server certificate.',
    fix: 'Install the correct CA chain, renew the certificate or fix the destination trust store.',
    next: ['btp-health-check destination <name>'],
  },
  {
    id: 'logs.hana-auth',
    title: 'HANA authentication failure',
    pattern: /authentication failed|SQL error 10\b|invalid username or password/i,
    status: 'warn',
    cause: 'The database rejected the credentials.',
    fix: 'Check the HANA binding/service key, user password and tenant mapping.',
    next: ['btp-health-check cf services', 'btp-health-check cf env <app>'],
  },
  {
    id: 'logs.hana-privilege',
    title: 'HANA privilege error',
    pattern: /insufficient privilege|SQL error 258/i,
    status: 'warn',
    cause: 'The database user lacks a required privilege.',
    fix: 'Grant the required HDI/container schema privileges or use the correct deployer user.',
    next: ['btp-health-check cf tasks <app>', 'btp-health-check cf logs <app> --errors'],
  },
  {
    id: 'logs.hana-unreachable',
    title: 'HANA instance unreachable',
    pattern:
      /SQL error -10709|cannot connect to (?:the )?HANA|HANA.*(?:unreachable|connection failed)/i,
    status: 'warn',
    cause: 'The HANA instance could not be reached.',
    fix: 'Check the HANA Cloud instance state and the service binding.',
    next: ['btp-health-check cf services'],
  },
  {
    id: 'logs.xsuaa-jwt',
    title: 'JWT or authentication failure',
    pattern:
      /Invalid JWT|jwt expired|invalid signature|invalid_client|audience.*(?:mismatch|not.*match)|401 unauthori[sz]ed/i,
    status: 'warn',
    cause: 'The token was rejected by XSUAA or the backend.',
    fix: 'Check the XSUAA binding, token audience/expiry and the destination authentication type.',
    next: ['btp-health-check destination <name>', 'btp-health-check scan .'],
  },
  {
    id: 'logs.cap-no-service',
    title: 'CAP service definition missing',
    pattern: /No service definition found/i,
    status: 'warn',
    cause: 'CAP could not find the requested service definition.',
    fix: 'Check the CDS model, service path and the `cds.requires` configuration.',
    next: ['btp-health-check scan . --format json'],
  },
  {
    id: 'logs.cap-db-missing',
    title: 'Database table missing',
    pattern: /no such table|invalid table name/i,
    status: 'warn',
    cause: 'A database table is missing or the schema was not deployed.',
    fix: 'Run the CAP deployer task (`cds deploy`/HDI) and check the service binding.',
    next: ['btp-health-check cf tasks <app>', 'btp-health-check cf services'],
  },
  {
    id: 'logs.csrf',
    title: 'CSRF token validation failed',
    pattern: /CSRF token validation failed/i,
    status: 'info',
    cause: 'A write request was sent without a valid CSRF token.',
    fix: 'Fetch a CSRF token first or use a read-only probe.',
    next: ['btp-health-check destination <name>'],
  },
  {
    id: 'logs.destination',
    title: 'Destination or backend failure',
    pattern:
      /invalid_client|invalid_grant|cloud connector.*location|502 bad gateway|no destination|principal propagation/i,
    status: 'warn',
    cause: 'A destination, Cloud Connector or backend call failed.',
    fix: 'Run the destination diagnosis for the failing destination.',
    next: ['btp-health-check destination <name> --all --format json'],
    knowledge: true,
  },
  {
    id: 'logs.unhandled-rejection',
    title: 'Unhandled promise rejection',
    pattern: /UnhandledPromiseRejection|uncaughtException/i,
    status: 'warn',
    cause: 'The Node.js process received an unhandled rejection or uncaught exception.',
    fix: 'Log and handle the failing promise; add a process-level guard until the root cause is fixed.',
    next: ['btp-health-check cf logs <app> --errors'],
  },
  {
    id: 'logs.log-rate-exceeded',
    title: 'Log rate limit exceeded',
    pattern: /exceeded log rate limit/i,
    status: 'warn',
    cause: 'The app exceeded its log rate limit; log lines were dropped.',
    fix: 'Reduce noisy logging or raise the log rate limit.',
    next: ['btp-health-check cf app <app>'],
  },
]);

/** Classifies parsed lines against the rule table. */
export function classifyLogs(lines: CfLogLine[]): LogClassification[] {
  const matches = new Map<string, LogClassification>();

  for (const line of lines) {
    for (const rule of LOG_RULES) {
      if (!rule.pattern.test(line.message)) {
        continue;
      }

      const current = matches.get(rule.id) ?? { rule, count: 0, samples: [] };
      current.count += 1;

      if (current.samples.length < 5) {
        current.samples.push(truncate(line.message, 240));
      }

      matches.set(rule.id, current);
    }
  }

  return [...matches.values()].sort((left, right) => left.rule.id.localeCompare(right.rule.id));
}

/** Converts a classification into a report finding, delegating destination causes. */
export function classificationToFinding(classification: LogClassification): ReportFinding {
  const { rule, count, samples } = classification;
  const knowledge = rule.knowledge && samples[0] ? explainError(samples[0]) : undefined;

  return finding(rule.status, rule.id, rule.title, {
    cause: `${knowledge?.cause ?? rule.cause} (${count} line(s))`,
    fix: knowledge?.fix ?? rule.fix,
    docs: knowledge?.docs,
    evidence: { count, samples },
    next: rule.next,
    confidence: count > 1 ? 'high' : 'medium',
  });
}
