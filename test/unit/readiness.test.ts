import type { Application, Request, Response } from 'express';
import { createReadinessHandler, installReadinessEndpoint } from '../../src/health/readiness';
import type { PluginConfig } from '../../src/config';
import type { CdsRuntime } from '../../src/types';

function cdsWithDb(run: (query: string) => Promise<unknown>): CdsRuntime {
  return { db: { run } } as unknown as CdsRuntime;
}

function responseRecorder(): Response & { statusCode: number; body?: unknown } {
  return {
    statusCode: 0,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  } as unknown as Response & { statusCode: number; body?: unknown };
}

const CONFIG: PluginConfig = {
  enabled: true,
  devUsers: true,
  healthEndpoint: false,
  readinessEndpoint: '/health/ready',
  memoryGuard: false,
  exposeHealthInProduction: false,
};

describe('readiness endpoint', () => {
  it('returns ready when SELECT 1 succeeds', async () => {
    const handler = createReadinessHandler(cdsWithDb(async () => [{ '1': 1 }]));
    const response = responseRecorder();

    await handler({} as Request, response);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ status: 'ready' });
  });

  it('returns unavailable when the database fails', async () => {
    const handler = createReadinessHandler(
      cdsWithDb(async () => {
        throw new Error('connection refused');
      })
    );
    const response = responseRecorder();

    await handler({} as Request, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual({ status: 'unavailable' });
  });

  it('returns unavailable when there is no database', async () => {
    const handler = createReadinessHandler({} as CdsRuntime);
    const response = responseRecorder();

    await handler({} as Request, response);

    expect(response.statusCode).toBe(503);
  });

  it('installs only when configured', () => {
    const routes: string[] = [];
    const app = {
      get: (route: string) => {
        routes.push(route);
      },
    } as unknown as Application;

    expect(
      installReadinessEndpoint(
        cdsWithDb(async () => undefined),
        app,
        CONFIG
      )
    ).toBe(true);
    expect(routes).toEqual(['/health/ready']);
    expect(
      installReadinessEndpoint(
        cdsWithDb(async () => undefined),
        app,
        {
          ...CONFIG,
          readinessEndpoint: false,
        }
      )
    ).toBe(false);
  });
});
