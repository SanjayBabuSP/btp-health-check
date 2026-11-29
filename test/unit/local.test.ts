import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runLocalChecks, type LocalCheck } from '../../src/local/xs';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'btp-local-'));

  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }

  return root;
}

function check(root: string, name: string): LocalCheck | undefined {
  return runLocalChecks(root).find((entry) => entry.name === name);
}

describe('local project checks', () => {
  it('fails missing XS scopes and route destinations', () => {
    const root = project({
      'xs-security.json': JSON.stringify({
        scopes: [{ name: '$XSAPPNAME.read' }, { name: '$XSAPPNAME.unused' }],
        'role-templates': [{ 'scope-references': ['$XSAPPNAME.read'] }],
      }),
      'srv/service.cds': "@requires: ['$XSAPPNAME.read', '$XSAPPNAME.write']\nservice S {}",
      'app/router/xs-app.json': JSON.stringify({
        routes: [
          {
            source: '/api',
            destination: 'S4',
            authenticationType: 'none',
            methods: ['POST'],
            csrfProtection: false,
          },
        ],
      }),
      'mta.yaml': `resources:
  - name: db
    type: com.sap.xs.hdi-container
`,
      'package.json': JSON.stringify({
        engines: { node: '>=20' },
        cds: { requires: { db: {} } },
      }),
    });

    try {
      const security = check(root, 'xs-security-roles');
      const destinations = check(root, 'xs-app-destinations');
      const auth = check(root, 'xs-app-auth');
      const engine = check(root, 'node-engine');

      expect(security?.status).toBe('fail');
      expect(security?.findings.map((finding) => finding.id)).toContain('local.xs-security-roles');
      expect(destinations?.status).toBe('fail');
      expect(destinations?.findings[0]?.cause).toContain('S4');
      expect(auth?.status).toBe('warn');
      expect(auth?.findings.map((finding) => finding.status)).toEqual(
        expect.arrayContaining(['warn', 'info'])
      );
      expect(engine?.status).toBe('warn');
      expect(engine?.findings[0]?.cause).toContain('20');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('passes a project whose scopes, destinations and resources line up', () => {
    const root = project({
      'xs-security.json': JSON.stringify({
        scopes: [{ name: '$XSAPPNAME.read' }],
        'role-templates': [{ 'scope-references': ['$XSAPPNAME.read'] }],
      }),
      'srv/service.cds': "@requires: '$XSAPPNAME.read'\nservice S {}",
      'app/router/xs-app.json': JSON.stringify({
        routes: [
          {
            source: '/api',
            destination: 'S4',
            authenticationType: 'xsuaa',
            csrfProtection: true,
          },
        ],
      }),
      'mta.yaml': `resources:
  - name: db
    type: com.sap.xs.hdi-container
destinations:
  - Name: S4
`,
      'package.json': JSON.stringify({
        engines: { node: '>=24' },
        cds: { requires: { db: {} } },
      }),
    });

    try {
      const checks = runLocalChecks(root);

      expect(checks.find((entry) => entry.name === 'xs-security-roles')?.status).toBe('pass');
      expect(checks.find((entry) => entry.name === 'xs-app-destinations')?.status).toBe('pass');
      expect(checks.find((entry) => entry.name === 'xs-app-auth')?.status).toBe('pass');
      expect(checks.find((entry) => entry.name === 'mta-cds-requires')?.status).toBe('pass');
      expect(checks.find((entry) => entry.name === 'node-engine')?.status).toBe('pass');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('explains a type mismatch between cds.requires and mta.yaml', () => {
    const root = project({
      'mta.yaml': `resources:
  - name: db
    type: com.sap.xs.uaa
`,
      'package.json': JSON.stringify({ cds: { requires: { db: {} } } }),
    });

    try {
      const result = check(root, 'mta-cds-requires');

      expect(result?.status).toBe('warn');
      expect(result?.findings[0]?.title).toContain('mismatch');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
