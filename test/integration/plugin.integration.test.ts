import '@cap-js/cds-test';
import cds from '@sap/cds';
import path from 'node:path';

const APP_DIR = path.join(__dirname, '../app');

describe('btp-health-check CAP integration', () => {
  const { GET } = (cds as any).test(APP_DIR);

  it('serves seeded data through OData', async () => {
    const res = await GET('/odata/v4/test/Items');

    expect(res.status).toBe(200);
    expect(res.data.value).toHaveLength(2);
    expect(res.data.value.map((item: { name: string }) => item.name)).toEqual(['Alpha', 'Beta']);
  });

  it('keeps the OData metadata endpoint intact', async () => {
    const res = await GET('/odata/v4/test/$metadata');

    expect(res.status).toBe(200);
    expect(res.data).toContain('EntityType');
  });

  it('lists mocked users through the dev switcher', async () => {
    const res = await GET('/-/users');

    expect(res.status).toBe(200);
    expect(res.data).toContain('alice');
    expect(res.data).toContain('bob');
    expect(res.data).toContain('/-/logout');
  });

  it('selects a user with a cookie', async () => {
    const res = await GET('/-/users?user=alice&redirect=/-/users', {
      maxRedirects: 0,
      validateStatus: () => true,
    });

    expect(res.status).toBe(302);
    expect(String(res.headers['set-cookie'])).toContain('cds-dev-user=alice');
  });

  it('uses the selected user for OData requests', async () => {
    const asBob = await GET('/odata/v4/test/whoami()', {
      headers: { cookie: 'cds-dev-user=bob' },
    });
    const anonymous = await GET('/odata/v4/test/whoami()');

    expect(asBob.status).toBe(200);
    expect([asBob.data, asBob.data?.value]).toContain('bob');
    expect([anonymous.data, anonymous.data?.value]).toContain('anonymous');
  });

  it('forces anonymous access on logout', async () => {
    const res = await GET('/-/logout', {
      maxRedirects: 0,
      validateStatus: () => true,
    });

    expect(res.status).toBe(302);
    expect(String(res.headers['set-cookie'])).toContain('cds-dev-user=__anonymous__');
  });

  it('serves the project health report', async () => {
    const res = await GET('/-/btp-health-check');

    expect(res.status).toBe(200);
    expect(res.data.tool).toBe('btp-health-check');
    expect(res.data.checks.map((check: { name: string }) => check.name)).toEqual(
      expect.arrayContaining(['i18n', 'memory', 'model'])
    );
    expect(res.data.i18n.summary.missing).toBe(0);
  });
});
