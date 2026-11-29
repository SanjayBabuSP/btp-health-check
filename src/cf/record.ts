import { CfApiError, createCfClient, cfCliRunner, type CfClient } from './client';
import { collectAppEvidence } from './evidence';
import { createFixtureRunner, createRecordingRunner, loadFixtureIndex } from './fixtures';
import type { FixtureIndex } from './fixtures';
import { runPreflight } from './preflight';
import type { CfAppEvidence, CfRunner, CfTargetInfo } from './types';

/** Records every read-only response needed by `app <name>`. */
export async function recordAppBundle(options: {
  app: string;
  dir: string;
  runner?: CfRunner;
  now?: Date;
  homeDir?: string;
  spaceName?: string;
  include?: string[];
  onWarning?: (message: string) => void;
}): Promise<{ index: FixtureIndex; evidence: CfAppEvidence; target: CfTargetInfo }> {
  const baseRunner = options.runner ?? cfCliRunner;
  const recording = createRecordingRunner({
    dir: options.dir,
    runner: baseRunner,
    app: options.app,
    now: options.now,
  });
  const client = createCfClient({ runner: recording.runner, onWarning: options.onWarning });
  const preflight = await runPreflight({
    client,
    runner: recording.runner,
    now: options.now,
    homeDir: options.homeDir,
    spaceName: options.spaceName,
    requireTarget: true,
  });
  const evidence = await collectAppEvidence(client, preflight.target, options.app, {
    spaceName: options.spaceName,
  });
  await recordExtraEvidence(client, recording.runner, evidence, options.include ?? []);
  const index = recording.finish({ target: preflight.target });

  return { index, evidence, target: preflight.target };
}

/** Creates a client and target from a recorded bundle without calling CF. */
export function openFixtureBundle(dir: string): {
  client: CfClient;
  target: CfTargetInfo;
  index: FixtureIndex;
} {
  const index = loadFixtureIndex(dir);
  const runner = createFixtureRunner(dir);
  const client = createCfClient({ runner });

  return {
    client,
    index,
    target: index.target
      ? { ...index.target, warnings: index.target.warnings ?? [] }
      : { warnings: [] },
  };
}

async function recordExtraEvidence(
  client: CfClient,
  runner: CfRunner,
  evidence: CfAppEvidence,
  include: string[]
): Promise<void> {
  const selected = new Set(include.map((entry) => entry.trim()).filter(Boolean));
  const guid = evidence.app.guid;

  for (const family of selected) {
    try {
      if (family === 'tasks') {
        await client.list(`/v3/apps/${guid}/tasks?order_by=-created_at&per_page=100`);
      } else if (family === 'builds') {
        await client.list(`/v3/builds?app_guids=${guid}&order_by=-created_at&per_page=20`);
      } else if (family === 'packages') {
        await client.list(`/v3/apps/${guid}/packages?order_by=-created_at`);
      } else if (family === 'droplets') {
        await client.list(`/v3/apps/${guid}/droplets?order_by=-created_at`);
      } else if (family === 'revisions') {
        await client.list(`/v3/apps/${guid}/revisions?per_page=100`);
        await optionalList(client, `/v3/apps/${guid}/revisions/deployed`);
      } else if (family === 'sidecars') {
        await client.list(`/v3/apps/${guid}/sidecars`);
      } else if (family === 'events') {
        await client.list(
          `/v3/audit_events?target_guids=${guid}&order_by=-created_at&per_page=100`
        );
      } else if (family === 'logs') {
        runner(['logs', evidence.app.name, '--recent']);
      }
    } catch (error) {
      if (!(error instanceof CfApiError) && family !== 'logs') {
        throw error;
      }
    }
  }
}

async function optionalList(client: CfClient, path: string): Promise<void> {
  try {
    await client.list(path);
  } catch (error) {
    if (!(error instanceof CfApiError)) {
      throw error;
    }
  }
}
