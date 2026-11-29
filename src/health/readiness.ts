import type { Application, Request, Response } from 'express';
import type { PluginConfig } from '../config';
import type { CdsRuntime } from '../types';

/** Creates a production-safe readiness handler that returns only `{ status }`. */
export function createReadinessHandler(
  cds: CdsRuntime
): (request: Request, response: Response) => Promise<void> {
  return async (_request, response) => {
    const ready = await databaseReady(cds);

    response.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
  };
}

/** Installs the readiness endpoint when configured; returns false when disabled. */
export function installReadinessEndpoint(
  cds: CdsRuntime,
  app: Application,
  config: PluginConfig
): boolean {
  const route = config.readinessEndpoint;

  if (!route) {
    return false;
  }

  app.get(route, createReadinessHandler(cds));
  return true;
}

async function databaseReady(cds: CdsRuntime): Promise<boolean> {
  const database = (cds as unknown as { db?: { run?: (query: string) => Promise<unknown> } }).db;

  if (!database || typeof database.run !== 'function') {
    return false;
  }

  try {
    await database.run('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
