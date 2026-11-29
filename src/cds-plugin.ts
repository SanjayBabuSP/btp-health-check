import type { Application } from 'express';
import cds from '@sap/cds';
import { getConfig } from './config';
import { installDevUsers } from './dev-users/middleware';
import { installHealthEndpoint } from './health/endpoint';
import { installReadinessEndpoint } from './health/readiness';
import { startMemoryGuard } from './memory/sampler';
import { LOG_NAMESPACE, PLUGIN_NAME } from './meta';

const LOG = cds.log(LOG_NAMESPACE);
let memoryGuardStarted = false;

cds.on('bootstrap', (app: Application) => {
  const config = getConfig(cds);

  if (!config.enabled) {
    LOG.info(`[${PLUGIN_NAME}] disabled`);
    return;
  }

  if (config.devUsers) {
    installDevUsers(cds, app);
  }

  installHealthEndpoint(cds, app, config);
  installReadinessEndpoint(cds, app, config);
});

cds.on('served', () => {
  const config = getConfig(cds);

  if (!config.enabled || !config.memoryGuard || memoryGuardStarted) {
    return;
  }

  memoryGuardStarted = true;
  const options = typeof config.memoryGuard === 'object' ? config.memoryGuard : {};
  startMemoryGuard({ ...options, logger: LOG });
  LOG.info(`[${PLUGIN_NAME}] memory guard started`);
});
