/** A service binding extracted from VCAP_SERVICES or a service key. */
export interface ServiceBinding {
  name: string;
  label?: string;
  tags?: string[];
  plan?: string;
  credentials: Record<string, unknown>;
}

/** All bindings discovered from the selected sources. */
export interface BindingCollection {
  services: Record<string, ServiceBinding[]>;
  sources: string[];
  vcapApplication?: Record<string, unknown>;
}

export interface BindingSourceOptions {
  sourceFiles?: string[];
  useEnvironment?: boolean;
  includeDefaultFiles?: boolean;
  cwd?: string;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip';

export interface DestinationCheck {
  id: string;
  title: string;
  status: CheckStatus;
  cause?: string;
  fix?: string;
  docs?: string;
  evidence?: Record<string, unknown>;
  next?: string[];
  details?: Record<string, unknown>;
}

export interface DestinationAuthToken {
  type?: string;
  value?: string;
  error?: string;
  http_status?: number;
  expires_in?: string | number;
}

export interface DestinationDocument {
  name: string;
  properties: Record<string, string>;
  authTokens: DestinationAuthToken[];
  raw: Record<string, unknown>;
}

import type { Logger } from '../types';

export interface DestinationReport {
  tool: 'btp-health-check';
  generatedAt: string;
  destination: string;
  status: 'pass' | 'warn' | 'fail';
  checks: DestinationCheck[];
  summary: { pass: number; warn: number; fail: number; skip: number; total: number };
}

export interface DiagnoseOptions {
  bindings?: BindingCollection;
  bindingSources?: BindingSourceOptions;
  destinationJson?: string;
  userToken?: string;
  probe?: boolean;
  probeMethod?: string;
  all?: boolean;
  offline?: boolean;
  showSecrets?: boolean;
  fetchImpl?: typeof fetch;
  now?: Date;
  timeoutMs?: number;
  logger?: Logger;
}
