import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];

for (const file of [
  'dist/index.js',
  'dist/cds-plugin.js',
  'dist/cli.js',
  'dist/main.js',
  'dist/main.d.ts',
]) {
  if (!existsSync(path.join(root, file))) {
    problems.push(`missing build output: ${file}`);
  }
}

if (!existsSync(path.join(root, 'cds-plugin.js'))) {
  problems.push('missing CAP auto-discovery entrypoint: cds-plugin.js');
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

for (const file of ['cds-plugin.js', 'dist/', 'schema/']) {
  if (!pkg.files?.includes(file)) {
    problems.push(`package.json "files" must include ${file}`);
  }
}

if (!existsSync(path.join(root, 'schema', 'report.v1.json'))) {
  problems.push('missing report schema: schema/report.v1.json');
}

if (pkg.exports?.['./schema/report.v1.json'] !== './schema/report.v1.json') {
  problems.push('package.json "exports" must expose ./schema/report.v1.json');
}

for (const name of [
  'btp-health-check',
  'odata-contract-diff',
  'cds-i18n-check',
  'cf-node-memory-guard',
  'cf-env-drift',
  'cds-dev-users',
]) {
  if (!pkg.bin?.[name]) {
    problems.push(`package.json "bin" must expose ${name}`);
  }
}

const api = require('../dist/main.js');

for (const name of [
  'getConfig',
  'DEFAULTS',
  'CONFIG_KEY',
  'LOG_NAMESPACE',
  'PLUGIN_NAME',
  'isRecord',
  'installDevUsers',
  'createDevUsersMiddleware',
  'listMockedUsers',
  'installHealthEndpoint',
  'scanProject',
  'runLocalChecks',
  'installReadinessEndpoint',
  'startMemoryGuard',
  'diagnoseDestination',
  'parseMetadataXml',
  'diffModels',
  'diffMetadataXml',
  'renderDiffReport',
  'checkI18n',
  'parseProperties',
  'compareSnapshots',
  'collectCfSnapshot',
  'explainCfCrash',
  'recommendMemory',
  'recommendMemoryFromPeak',
  'parseMaxOldSpaceSize',
  'createCfClient',
  'runPreflight',
  'collectAppEvidence',
  'collectSpaceEvidence',
  'assessApp',
  'assessSpace',
  'renderCfAssessment',
  'recordAppBundle',
  'openFixtureBundle',
  'nodeEolInfo',
  'loadAppBindings',
  'createCfInspector',
  'createTimeline',
  'classifyLogs',
  'rankRootCauses',
  'fromCfAssessment',
  'fromAuditReport',
  'auditCapProject',
  'resolveAuditCategories',
  'renderAuditText',
  'renderAuditMarkdown',
  'renderAuditHtml',
  'renderSarif',
]) {
  if (!(name in api)) {
    problems.push(`dist/main.js does not export ${name}`);
  }
}

const expectedPluginEntry = path.join(root, 'cds-plugin.js');

try {
  const resolvedPlugin = require.resolve(`${pkg.name}/cds-plugin`, { paths: [root] });

  if (resolvedPlugin !== expectedPluginEntry) {
    problems.push(`CAP subpath resolved to ${resolvedPlugin}, expected ${expectedPluginEntry}`);
  }
} catch (error) {
  problems.push(`CAP subpath ${pkg.name}/cds-plugin is not resolvable: ${error.message}`);
}

try {
  require.resolve(pkg.name, { paths: [root] });
} catch (error) {
  problems.push(`public API entrypoint ${pkg.name} is not resolvable: ${error.message}`);
}

const testDir = path.join(root, 'test');
if (existsSync(testDir)) {
  for (const file of walk(testDir)) {
    const content = readFileSync(file, 'utf8');
    if (/\.only\(/.test(content) || /\b(it|describe)\.only\b/.test(content)) {
      problems.push(`focused test left in ${path.relative(root, file)}`);
    }
  }
}

if (problems.length > 0) {
  console.error('Package verification failed:');
  for (const problem of problems) {
    console.error(`  - ${problem}`);
  }
  process.exit(1);
}

console.log(`Package verification passed: ${pkg.name}@${pkg.version}`);

function walk(dir) {
  const files = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...walk(full));
    } else {
      files.push(full);
    }
  }

  return files;
}
