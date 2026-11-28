import type { CdsRuntime } from '../../src/types';

interface MockCdsOptions {
  requires?: Record<string, unknown>;
  root?: Record<string, unknown>;
  production?: boolean;
}

export interface MockLogger {
  debug: jest.Mock;
  info: jest.Mock;
  warn: jest.Mock;
  error: jest.Mock;
}

export interface MockCds {
  cds: CdsRuntime;
  logger: MockLogger;
}

export function createLogger(): MockLogger {
  return {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

export function createMockCds(options: MockCdsOptions = {}): MockCds {
  const logger = createLogger();
  const env = {
    production: options.production ?? false,
    requires: options.requires ?? {},
    ...(options.root ?? {}),
  };

  const cds = {
    env,
    root: '/tmp/test-project',
    log: jest.fn(() => logger),
  } as unknown as CdsRuntime;

  return { cds, logger };
}
