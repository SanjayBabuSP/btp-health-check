import type { Application, Request, Response } from 'express';
import {
  ANONYMOUS_USER,
  DEV_USER_COOKIE,
  findDevUser,
  isDevProfile,
  listMockedUsers,
} from '../../src/dev-users/users';
import { createDevUsersMiddleware, installDevUsers } from '../../src/dev-users/middleware';
import { CONFIG_KEY } from '../../src/meta';
import { createMockCds } from '../helpers/mock-cds';

function configuredCds(): ReturnType<typeof createMockCds> {
  return createMockCds({
    requires: {
      auth: {
        kind: 'mocked',
        users: {
          alice: { roles: ['admin'], tenant: 't1' },
          bob: 'secret',
          carol: true,
          dave: { features: ['x'], attr: { region: 'EU' } },
          '*': true,
        },
      },
    },
  });
}

function mockRequest(url: string, cookie?: string): Request {
  return {
    url,
    headers: cookie ? { cookie: `${DEV_USER_COOKIE}=${cookie}` } : {},
  } as unknown as Request;
}

function mockResponse(): {
  res: Response;
  headers: Record<string, string | string[] | number>;
  body: () => string;
} {
  let body = '';
  const headers: Record<string, string | string[] | number> = {};
  const res = {
    statusCode: 200,
    setHeader(name: string, value: string | string[] | number) {
      headers[name] = value;
    },
    end(value?: string) {
      body = value ?? '';
    },
  } as unknown as Response;

  return { res, headers, body: () => body };
}

describe('dev user configuration', () => {
  it('reads mocked users in all supported forms', () => {
    const { cds } = configuredCds();
    const users = listMockedUsers(cds);

    expect(users.map((user) => user.id)).toEqual(['alice', 'bob', 'carol', 'dave']);
    expect(findDevUser(cds, 'alice')).toMatchObject({
      roles: ['admin'],
      tenant: 't1',
    });
    expect(findDevUser(cds, 'bob')?.password).toBe('secret');
    expect(findDevUser(cds, 'carol')?.roles).toEqual([]);
    expect(findDevUser(cds, 'dave')?.attributes).toEqual({ region: 'EU' });
    expect(findDevUser(cds, 'nobody')).toBeUndefined();
  });

  it('fails closed outside mocked/basic development profiles', () => {
    expect(isDevProfile(createMockCds().cds)).toBe(true);

    const mocked = createMockCds({
      requires: { auth: { kind: 'mocked' } },
    }).cds;
    const basic = createMockCds({ requires: { auth: { kind: 'basic' } } }).cds;
    const jwt = createMockCds({ requires: { auth: { kind: 'jwt' } } }).cds;
    const production = createMockCds({
      production: true,
      requires: { auth: { kind: 'mocked' } },
    }).cds;
    const originalNodeEnv = process.env.NODE_ENV;

    try {
      process.env.NODE_ENV = 'production';
      expect(isDevProfile(mocked)).toBe(false);
      process.env.NODE_ENV = 'development';
      expect(isDevProfile(mocked)).toBe(true);
      expect(isDevProfile(basic)).toBe(true);
      expect(isDevProfile(jwt)).toBe(false);
      expect(isDevProfile(production)).toBe(false);
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });
});

describe('dev user middleware', () => {
  it('serves the picker with roles and attributes', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const { res, body } = mockResponse();
    const next = jest.fn();

    middleware(mockRequest('/-/users'), res, next);

    expect(res.statusCode).toBe(200);
    expect(body()).toContain('alice');
    expect(body()).toContain('admin');
    expect(body()).toContain('region=EU');
    expect(next).not.toHaveBeenCalled();
  });

  it('selects a user with a cookie and a safe redirect', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const { res, headers } = mockResponse();

    middleware(mockRequest('/-/users?user=alice&redirect=//evil.example.com'), res, jest.fn());

    expect(res.statusCode).toBe(302);
    expect(headers['Set-Cookie']).toContain(`${DEV_USER_COOKIE}=alice`);
    expect(headers.Location).toBe('/');
  });

  it('rejects unknown users', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const { res, body } = mockResponse();

    middleware(mockRequest('/-/users?user=mallory'), res, jest.fn());

    expect(res.statusCode).toBe(400);
    expect(body()).toContain('not configured');
  });

  it('maps a user cookie to an Authorization header', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const req = mockRequest('/odata/v4/test/Items', 'alice');
    const { res } = mockResponse();

    middleware(req, res, jest.fn());

    expect(req.headers.authorization).toBe(`Basic ${Buffer.from('alice:').toString('base64')}`);
  });

  it('maps an anonymous cookie to no Authorization header', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const req = mockRequest('/odata/v4/test/Items', ANONYMOUS_USER);
    req.headers.authorization = 'Basic abc';
    const { res } = mockResponse();

    middleware(req, res, jest.fn());

    expect(req.headers.authorization).toBeUndefined();
  });

  it('logs out by setting the anonymous cookie', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const { res, headers } = mockResponse();

    middleware(mockRequest('/-/logout'), res, jest.fn());

    expect(res.statusCode).toBe(302);
    expect(headers['Set-Cookie']).toContain(ANONYMOUS_USER);
    expect(headers.Location).toBe('/-/users?loggedOut=1');
  });

  it('ignores unknown cookies and passes through', () => {
    const { cds } = configuredCds();
    const middleware = createDevUsersMiddleware(cds);
    const req = mockRequest('/something', 'mallory');
    const { res } = mockResponse();
    const next = jest.fn();

    middleware(req, res, next);

    expect(req.headers.authorization).toBeUndefined();
    expect(next).toHaveBeenCalled();
  });

  it('installs only in development profiles', () => {
    const dev = configuredCds();
    const production = createMockCds({ production: true, requires: { auth: { kind: 'mocked' } } });
    const devApp = { use: jest.fn() } as unknown as Application;
    const prodApp = { use: jest.fn() } as unknown as Application;

    expect(installDevUsers(dev.cds, devApp)).toBe(true);
    expect(devApp.use).toHaveBeenCalled();
    expect(installDevUsers(production.cds, prodApp)).toBe(false);
    expect(prodApp.use).not.toHaveBeenCalled();
  });

  it('honours the config switch indirectly through the plugin', () => {
    const { cds } = createMockCds({
      requires: { [CONFIG_KEY]: { enabled: true } },
    });

    expect(isDevProfile(cds)).toBe(true);
  });
});
