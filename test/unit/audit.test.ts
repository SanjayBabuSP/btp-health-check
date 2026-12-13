import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditCapProject, resolveCategories } from '../../src/audit/scan';
import { renderAuditHtml, renderAuditMarkdown, renderAuditText } from '../../src/audit/render';
import { scoreAudit, scoreCategory } from '../../src/audit/score';
import { AUDIT_CATEGORIES, type AuditFinding } from '../../src/audit/types';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'btp-audit-'));

  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }

  return root;
}

function cleanProject(overrides: Record<string, string> = {}): string {
  return project({
    'package.json': JSON.stringify({
      name: 'clean-cap',
      version: '1.0.0',
      private: true,
      dependencies: {
        '@sap/cds': '^9.1.0',
        helmet: '^8.0.0',
      },
      devDependencies: {
        '@cap-js/cds-test': '^1.0.0',
      },
      scripts: { test: 'jest' },
      engines: { node: '>=24' },
      cds: { requires: { auth: { kind: 'xsuaa' } } },
    }),
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': {},
        'node_modules/@sap/cds': { version: '9.1.0' },
      },
    }),
    '.gitignore': '.cdsrc-private.json\ndefault-env.json\n.env\n',
    'server.js': `const cds = require('@sap/cds');
const helmet = require('helmet');
cds.on('bootstrap', (app) => {
  app.use(helmet({ contentSecurityPolicy: { directives: {} } }));
  app.get('/health', (_, res) => res.status(200).send('UP'));
});
module.exports = cds.server;
`,
    'srv/service.js': `module.exports = class S extends require('@sap/cds').ApplicationService {
  init() {
    this.on('READ', 'Books', (req, next) => {
      if (req.query.SELECT.count) return [{ $count: 1 }];
      return next();
    });
    return super.init();
  }
};
`,
    'srv/service.cds': 'entity Books { key ID: Integer; price: Decimal(10,2); }',
    'xs-security.json': JSON.stringify({ scopes: [] }),
    'app/router/xs-app.json': JSON.stringify({
      routes: [
        {
          source: '/api',
          target: 'srv-api',
          csrfProtection: true,
          methods: ['POST'],
        },
      ],
    }),
    'mta.yaml': 'resources:\n  - name: db\n    type: com.sap.xs.hdi-container\n',
    'test/unit/service.test.js': 'test("service", () => {});',
    '.github/workflows/ci.yml': 'name: ci\n',
    ...overrides,
  });
}

describe('CAP best-practices audit', () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function tracked(root: string): string {
    roots.push(root);
    return root;
  }

  it('scores a clean CAP project at 100', () => {
    const report = auditCapProject(tracked(cleanProject()));

    expect(report.status).toBe('pass');
    expect(report.score).toBe(100);
    expect(report.categories.map((category) => category.id)).toEqual(
      AUDIT_CATEGORIES.map((category) => category.id)
    );
    expect(report.findings.filter((finding) => finding.status === 'fail')).toHaveLength(0);
  });

  it('finds dependency, security, error, data and hygiene problems', () => {
    const report = auditCapProject(
      tracked(
        project({
          'package.json': JSON.stringify({
            name: 'broken-cap',
            version: '1.0.0',
            dependencies: { '@sap/cds': '8.0.0' },
          }),
          '.gitignore': '',
          '.cdsrc-private.json': '{"password":"secret"}',
          'server.js': `const cds = require('@sap/cds');
const cors = require('cors');
process.on('uncaughtException', () => {});
cds.on('bootstrap', (app) => app.use(cors()));
module.exports = cds.server;
`,
          'srv/service.js': `module.exports = class S extends require('@sap/cds').ApplicationService {
  init() {
    this.on('READ', 'Books', async (req) => {
      try {
        return [{ price: price + 1 }];
      } catch (e) {
        throw new Error(e.message);
      }
    });
    return super.init();
  }
};
`,
          'srv/service.cds': 'entity Books { key ID: Integer; price: Decimal(10,2); }',
          'app/router/xs-app.json': JSON.stringify({
            routes: [{ source: '/api', csrfProtection: false, methods: ['POST'] }],
          }),
        })
      )
    );

    expect(report.status).toBe('fail');
    expect(report.score).toBeLessThan(60);
    expect(ids(report)).toEqual(
      expect.arrayContaining([
        'deps.lockfile',
        'deps.caret',
        'deps.cap-major',
        'deps.node-engine',
        'security.helmet',
        'security.csrf',
        'security.cors',
        'errors.crash-handler',
        'errors.origin',
        'data.decimal-int64',
        'data.custom-count',
        'hygiene.private-config',
        'hygiene.tests',
      ])
    );
    expect(report.findings.find((finding) => finding.id === 'security.csrf')?.status).toBe('fail');
    expect(report.findings.find((finding) => finding.id === 'security.cors')?.status).toBe('fail');
  });

  it('does not fail CSRF on a GET-only App Router route', () => {
    const report = auditCapProject(
      tracked(
        cleanProject({
          'app/router/xs-app.json': JSON.stringify({
            routes: [{ source: '/api', methods: ['GET'], csrfProtection: false }],
          }),
        })
      )
    );

    expect(report.findings.find((finding) => finding.id === 'security.csrf')?.status).toBe('pass');
  });

  it('fails an explicitly disabled Content Security Policy', () => {
    const report = auditCapProject(
      tracked(
        cleanProject({
          'server.js': `const cds = require('@sap/cds');
const helmet = require('helmet');
cds.on('bootstrap', (app) => app.use(helmet({ contentSecurityPolicy: false })));
module.exports = cds.server;
`,
        })
      )
    );

    expect(report.findings.find((finding) => finding.id === 'security.csp')?.status).toBe('fail');
  });

  it('filters categories and renormalises the score', () => {
    const report = auditCapProject(tracked(cleanProject()), { categories: ['dependencies'] });

    expect(report.categories).toHaveLength(1);
    expect(report.categories[0]?.id).toBe('dependencies');
    expect(report.findings.every((finding) => finding.category === 'dependencies')).toBe(true);
    expect(resolveCategories(['security'])).toEqual(['security']);
    expect(() => resolveCategories(['unknown' as never])).toThrow('Unknown audit category');
  });

  it('computes category and overall scores from weighted applicable audits', () => {
    const findings: AuditFinding[] = [
      { id: 'a', title: 'A', status: 'pass', category: 'dependencies', weight: 1 },
      { id: 'b', title: 'B', status: 'warn', category: 'dependencies', weight: 1 },
      { id: 'c', title: 'C', status: 'fail', category: 'security', weight: 1 },
      { id: 'd', title: 'D', status: 'info', category: 'security', weight: 0 },
    ];
    const categories = AUDIT_CATEGORIES.filter(
      (category) => category.id === 'dependencies' || category.id === 'security'
    );
    const scored = scoreAudit(findings, categories);

    expect(scoreCategory(findings.slice(0, 2))).toBe(75);
    expect(scored.score).toBe(33);
    expect(scored.status).toBe('fail');
    expect(scored.categories.find((category) => category.id === 'security')?.score).toBe(0);
  });

  it('renders text, Markdown and escaped HTML', () => {
    const report = auditCapProject(
      tracked(
        cleanProject({
          'package.json': JSON.stringify({
            name: '<script>alert(1)</script>',
            version: '1.0.0',
            dependencies: { '@sap/cds': '^9.1.0' },
            engines: { node: '>=24' },
          }),
        })
      )
    );
    const text = renderAuditText(report);
    const markdown = renderAuditMarkdown(report);
    const html = renderAuditHtml(report);

    expect(text).toContain('CAP best-practice audit:');
    expect(text).toContain('Score:');
    expect(markdown).toContain('| Category | Score | Status |');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('rejects a directory that is not a CAP project', () => {
    const root = tracked(project({ 'package.json': '{}' }));

    expect(() => auditCapProject(root)).toThrow('No CAP project detected');
  });
});

function ids(report: ReturnType<typeof auditCapProject>): string[] {
  return report.findings.map((finding) => finding.id);
}
