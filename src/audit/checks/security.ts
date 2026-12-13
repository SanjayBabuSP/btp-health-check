import { isRecord } from '../../utils';
import type { AuditProject } from '../project';
import { projectText } from '../project';
import { capDocs, type AuditFinding } from '../types';
import { finding, isRuntimeSource, lineOf } from './util';

interface AppRouterRoute {
  source?: string;
  csrfProtection?: boolean;
  methods?: string[];
}

/** Audits the security configuration recommended by the CAP best practices. */
export function auditSecurity(project: AuditProject): AuditFinding[] {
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
  const hasHelmet = Boolean(project.dependencies.helmet ?? project.devDependencies.helmet);
  const helmetUse = findMatch(source, /app\.use\s*\(\s*helmet\s*\(/);
  const customCsp = findMatch(allText, /Content-Security-Policy/i);
  const cspConfig = findMatch(source, /contentSecurityPolicy\s*:/);
  const cspDisabled = findMatch(source, /contentSecurityPolicy\s*:\s*false/);

  if (helmetUse) {
    findings.push(
      finding('security', 'security.helmet', 'pass', 'Helmet is mounted', {
        weight: 2,
        cause: 'The Express bootstrap mounts helmet.',
        docs: capDocs('securing-your-application'),
        location: helmetUse.location,
        confidence: 'high',
      })
    );
  } else if (hasHelmet) {
    findings.push(
      finding('security', 'security.helmet', 'warn', 'Helmet is installed but not mounted', {
        weight: 2,
        cause: 'package.json contains helmet, but no app.use(helmet(...)) call was found.',
        fix: 'Mount helmet in cds.on("bootstrap", app => app.use(helmet())).',
        docs: capDocs('securing-your-application'),
        next: ['Add app.use(helmet()) to server.js'],
        confidence: 'medium',
      })
    );
  } else {
    findings.push(
      finding('security', 'security.helmet', 'warn', 'Helmet is not used', {
        weight: 2,
        cause: 'No helmet dependency or app.use(helmet(...)) call was found.',
        fix: 'Add helmet and mount it during CAP bootstrap to set common security headers.',
        docs: capDocs('securing-your-application'),
        next: ['npm install helmet', 'Add app.use(helmet()) to server.js'],
        confidence: 'high',
      })
    );
  }

  if (cspDisabled) {
    findings.push(
      finding('security', 'security.csp', 'fail', 'Content Security Policy is disabled', {
        weight: 2,
        cause: 'Helmet is configured with contentSecurityPolicy: false.',
        fix: 'Enable a CSP and add the directives your UI needs.',
        docs: capDocs('content-security-policy-csp'),
        location: cspDisabled.location,
        confidence: 'high',
      })
    );
  } else if (helmetUse || cspConfig || customCsp) {
    findings.push(
      finding('security', 'security.csp', 'pass', 'Content Security Policy is configured', {
        weight: 2,
        cause: helmetUse
          ? 'Helmet applies its default Content Security Policy.'
          : 'A Content Security Policy configuration or header was found.',
        docs: capDocs('content-security-policy-csp'),
        location: cspConfig?.location ?? customCsp?.location,
        confidence: helmetUse ? 'medium' : 'high',
      })
    );
  } else {
    findings.push(
      finding('security', 'security.csp', 'warn', 'Content Security Policy is missing', {
        weight: 2,
        cause: 'No Content Security Policy configuration or header was found.',
        fix: 'Use helmet({ contentSecurityPolicy: ... }) and add the directives your UI needs.',
        docs: capDocs('content-security-policy-csp'),
        next: ['Configure helmet.contentSecurityPolicy'],
        confidence: 'medium',
      })
    );
  }

  const routes = readAppRouterRoutes(project);
  const disabledCsrf = routes.filter(
    (route) => route.csrfProtection === false && isWriteRoute(route)
  );
  const customCsrf = findMatch(source, /X-CSRF-Token|csurf|csrf\s*\(/i);

  if (disabledCsrf.length > 0) {
    findings.push(
      finding('security', 'security.csrf', 'fail', 'CSRF protection is disabled', {
        weight: 3,
        cause: `${disabledCsrf.length} App Router route(s) set csrfProtection to false.`,
        fix: 'Enable CSRF protection for browser write routes; let App Router protect them by default.',
        docs: capDocs('cross-site-request-forgery-csrf-token'),
        evidence: { routes: disabledCsrf.map((route) => route.source) },
        confidence: 'high',
      })
    );
  } else if (routes.length > 0 || customCsrf) {
    findings.push(
      finding('security', 'security.csrf', 'pass', 'CSRF protection is configured', {
        weight: 3,
        cause:
          routes.length > 0
            ? 'App Router routes are present without disabling CSRF protection.'
            : 'A custom CSRF token handler was found.',
        docs: capDocs('cross-site-request-forgery-csrf-token'),
        location: customCsrf?.location,
        confidence: routes.length > 0 ? 'medium' : 'high',
      })
    );
  } else {
    findings.push(
      finding('security', 'security.csrf', 'warn', 'No CSRF protection was found', {
        weight: 3,
        cause: 'No App Router route and no custom CSRF handler were found.',
        fix: 'Use App Router for the UI or add CSRF token handling to write endpoints.',
        docs: capDocs('cross-site-request-forgery-csrf-token'),
        confidence: 'medium',
      })
    );
  }

  const wildcardCors = findMatch(
    allText,
    /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]|origin\s*:\s*(?:['"]\*['"]|true)|app\.use\s*\(\s*cors\s*\(\s*\)/
  );
  const explicitCors = findMatch(
    allText,
    /origin\s*:\s*\[|origin\s*:\s*['"][^'"]+['"]|allowedOrigins\s*:/
  );

  if (wildcardCors) {
    findings.push(
      finding('security', 'security.cors', 'fail', 'CORS allows every origin', {
        weight: 2,
        cause: 'A wildcard Access-Control-Allow-Origin or default cors() middleware was found.',
        fix: 'Use an explicit origin allow-list in App Router or the CAP bootstrap.',
        docs: capDocs('cross-origin-resource-sharing-cors'),
        location: wildcardCors.location,
        confidence: 'high',
      })
    );
  } else if (explicitCors) {
    findings.push(
      finding('security', 'security.cors', 'pass', 'CORS uses an explicit allow-list', {
        weight: 2,
        cause: 'An explicit CORS origin configuration was found.',
        docs: capDocs('cross-origin-resource-sharing-cors'),
        location: explicitCors.location,
        confidence: 'medium',
      })
    );
  } else {
    findings.push(
      finding('security', 'security.cors', 'pass', 'No permissive CORS configuration found', {
        weight: 2,
        cause: 'No wildcard CORS configuration was found.',
        docs: capDocs('cross-origin-resource-sharing-cors'),
        confidence: 'medium',
      })
    );
  }

  const hasXsSecurity = project.files.some((file) => /(^|\/)xs-security\.json$/.test(file));
  const cdsRequires = project.cds?.requires;
  const authRequirement =
    (isRecord(cdsRequires) && cdsRequires.auth !== undefined && cdsRequires.auth !== false) ||
    findMatch(
      projectText(project, (file) => file.endsWith('.cds')),
      /@requires|@restrict/
    ) !== undefined;

  if (hasXsSecurity || authRequirement) {
    findings.push(
      finding(
        'security',
        'security.auth',
        'pass',
        'Authentication or authorisation is configured',
        {
          weight: 1,
          cause: hasXsSecurity
            ? 'xs-security.json is present.'
            : 'A CDS @requires or @restrict annotation was found.',
          docs: capDocs('securing-your-application'),
          confidence: 'medium',
        }
      )
    );
  } else {
    findings.push(
      finding('security', 'security.auth', 'warn', 'No authentication configuration found', {
        weight: 1,
        cause: 'No xs-security.json, cds.requires.auth or CDS @requires/@restrict was found.',
        fix: 'Confirm the app is not unintentionally open; add XSUAA and service authorisation.',
        docs: capDocs('securing-your-application'),
        confidence: 'low',
      })
    );
  }

  return findings;
}

function isWriteRoute(route: AppRouterRoute): boolean {
  if (!route.methods || route.methods.length === 0) {
    return true;
  }

  return route.methods.some((method) => /POST|PUT|PATCH|DELETE/i.test(method));
}

function readAppRouterRoutes(project: AuditProject): AppRouterRoute[] {
  const routes: AppRouterRoute[] = [];

  for (const file of project.appRouterFiles) {
    const text = project.text.get(file);

    if (!text) {
      continue;
    }

    try {
      const parsed = JSON.parse(text) as unknown;

      if (!isRecord(parsed) || !Array.isArray(parsed.routes)) {
        continue;
      }

      for (const route of parsed.routes) {
        if (!isRecord(route)) {
          continue;
        }

        routes.push({
          source: typeof route.source === 'string' ? route.source : undefined,
          csrfProtection:
            typeof route.csrfProtection === 'boolean' ? route.csrfProtection : undefined,
          methods: Array.isArray(route.methods)
            ? route.methods.filter((method): method is string => typeof method === 'string')
            : undefined,
        });
      }
    } catch {
      continue;
    }
  }

  return routes;
}

function findMatch(
  entries: Array<{ file: string; text: string }>,
  pattern: RegExp
): { location: { file: string; line: number } } | undefined {
  for (const entry of entries) {
    const match = pattern.exec(entry.text);

    if (match?.index !== undefined) {
      return {
        location: { file: entry.file, line: lineOf(entry.text, match.index) },
      };
    }
  }

  return undefined;
}
