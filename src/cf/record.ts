import { createCfClient, cfCliRunner, type CfClient } from './client';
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
