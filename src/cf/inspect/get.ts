import type { CfClient } from '../client';
import type { ReportFinding } from '../../report/types';
import { isRecord, redactDeep } from '../../utils';
import { finding } from './util';

/** Runs one allow-listed GET and deep-redacts the result. */
export async function collectGet(client: CfClient, path: string): Promise<unknown> {
  return redactDeep(await client.get<unknown>(path));
}

/** Describes the raw GET result without printing secret values. */
export function analyzeGet(path: string, value: unknown): ReportFinding[] {
  const evidence = {
    path,
    type: Array.isArray(value) ? 'array' : typeof value,
    keys: isRecord(value) ? Object.keys(value).sort() : undefined,
    count: Array.isArray(value) ? value.length : undefined,
  };

  return [
    finding('info', 'cf.get.result', 'Raw Cloud Foundry GET result', {
      cause: `The allow-listed GET ${path} succeeded. Values are redacted.`,
      evidence,
      docs: 'https://github.com/SanjayBabuSP/btp-health-check/blob/main/docs/05-reference/CF_ASSESSMENT.md#cf.get.result',
    }),
  ];
}
