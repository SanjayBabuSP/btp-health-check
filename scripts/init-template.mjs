#!/usr/bin/env node

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE_NAME = 'cap-js-plugin-template';
const TEMPLATE_CONFIG_KEY = 'pluginTemplate';
const DEFAULT_VERSION = '0.1.0';
const argv = process.argv.slice(2);

const SKIPPED_DIRS = new Set(['.git', 'coverage', 'dist', 'dist-test', 'node_modules']);
const SKIPPED_FILES = new Set([
  'package.json',
  'package-lock.json',
  'README.md',
  'scripts/check-publishable.mjs',
  'scripts/init-template.mjs',
  'scripts/templates/README.plugin.md',
]);

if (hasFlag('help')) {
  console.log(`Usage: npm run template:init -- --name <package> [options]

Options:
  --name <package>        npm package name, for example @acme/cap-audit
  --description <text>    package description
  --author <name>         author name
  --repo <url>            GitHub repository URL or owner/repo
  --config-key <key>      cds.requires config key (default: camelCase name)
  --log-namespace <name>  CDS log namespace (default: unscoped package name)
  --publish               remove "private": true
  --dry-run               show files that would change without writing
  --force                 re-run even if the package has already been renamed
  --help                  show this help
`);
  process.exit(0);
}

const interactive = process.stdin.isTTY && !flag('name');

let name = flag('name');
let description = flag('description');
let author = flag('author');
let repoInput = flag('repo');
let publish = hasFlag('publish');

if (interactive) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  name = (await rl.question('Package name (for example @acme/cap-audit): ')).trim();
  description = (await rl.question('Description: ')).trim();
  author = (await rl.question('Author: ')).trim();
  repoInput = (await rl.question('GitHub repository URL (optional): ')).trim();
  const removePrivate = (await rl.question('Remove "private": true now? (y/N): ')).trim();
  publish = /^y(es)?$/i.test(removePrivate);
  rl.close();
}

if (typeof name !== 'string') {
  fail('A package name is required. Pass --name <package> or run interactively.');
}

name = name.trim();

if (name === TEMPLATE_NAME) {
  fail('Choose a package name different from the template name.');
}

if (!/^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(name)) {
  fail(`Invalid npm package name: ${name}`);
}

const pkgPath = path.join(root, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

if (pkg.name !== TEMPLATE_NAME && !hasFlag('force')) {
  fail(`This package is already named "${pkg.name}". Use --force to run the initializer again.`);
}

const unscoped = name.includes('/') ? name.split('/').pop() : name;
const configKey = normalizeConfigKey(
  typeof flag('config-key') === 'string' ? flag('config-key') : toCamelCase(unscoped)
);
const logNamespace = typeof flag('log-namespace') === 'string' ? flag('log-namespace') : unscoped;
const finalDescription =
  typeof description === 'string' && description.trim()
    ? description.trim()
    : `SAP CAP plugin for ${unscoped}`;
const finalAuthor = typeof author === 'string' ? author.trim() : (pkg.author ?? '');

if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(configKey)) {
  fail(`Invalid configuration key: ${configKey}`);
}

if (!/^[a-z0-9][a-z0-9._-]*$/.test(logNamespace)) {
  fail(`Invalid log namespace: ${logNamespace}`);
}

const existingRepo =
  typeof pkg.repository?.url === 'string'
    ? pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')
    : '';
const repoBase =
  typeof repoInput === 'string' && repoInput.trim()
    ? normalizeRepo(repoInput)
    : existingRepo && !existingRepo.includes('YOUR_ORG')
      ? existingRepo.replace(new RegExp(`${escapeRegExp(TEMPLATE_NAME)}$`), unscoped)
      : `https://github.com/YOUR_ORG/${unscoped}`;
const owner = githubOwner(repoBase);

const changes = new Map();

for (const file of walk(root)) {
  const relative = path.relative(root, file).split(path.sep).join('/');

  if (SKIPPED_FILES.has(relative)) {
    continue;
  }

  const original = readFileSync(file, 'utf8');

  if (original.includes('\0')) {
    continue;
  }

  let next = original;
  next = replaceAll(next, TEMPLATE_NAME, name);
  next = replaceAll(next, TEMPLATE_CONFIG_KEY, configKey);

  if (owner) {
    next = replaceAll(next, 'YOUR_ORG', owner);
  }

  if (next !== original) {
    changes.set(file, next);
  }
}

const metaPath = path.join(root, 'src/meta.ts');
const meta = changes.get(metaPath) ?? readFileSync(metaPath, 'utf8');
changes.set(
  metaPath,
  meta.replace(
    /export const LOG_NAMESPACE = '[^']*';/,
    `export const LOG_NAMESPACE = '${logNamespace}';`
  )
);

const nextPkg = {
  ...pkg,
  name,
  version: DEFAULT_VERSION,
  description: finalDescription,
  repository: { type: 'git', url: `git+${repoBase}.git` },
  bugs: { url: `${repoBase}/issues` },
  homepage: `${repoBase}#readme`,
};

if (finalAuthor) {
  nextPkg.author = finalAuthor;
}

if (publish) {
  delete nextPkg.private;
}

changes.set(pkgPath, `${JSON.stringify(nextPkg, null, 2)}\n`);

const repoPath = repoBase.replace(/^https?:\/\/[^/]+\//, '');
const readmeTemplate = readFileSync(path.join(root, 'scripts/templates/README.plugin.md'), 'utf8');
const readme = readmeTemplate
  .split('{{name}}')
  .join(name)
  .split('{{encodedName}}')
  .join(encodeURIComponent(name))
  .split('{{description}}')
  .join(finalDescription)
  .split('{{repoPath}}')
  .join(repoPath)
  .split('{{configKey}}')
  .join(configKey)
  .split('{{logNamespace}}')
  .join(logNamespace);

changes.set(path.join(root, 'README.md'), readme);

changes.set(
  path.join(root, '.release-please-manifest.json'),
  `${JSON.stringify({ '.': DEFAULT_VERSION }, null, 2)}\n`
);

const lockPath = path.join(root, 'package-lock.json');

try {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  lock.name = name;
  lock.version = DEFAULT_VERSION;

  if (lock.packages?.['']) {
    lock.packages[''].name = name;
    lock.packages[''].version = DEFAULT_VERSION;
  }

  changes.set(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
} catch {
  // No lockfile yet; npm install will create one with the new metadata.
}

const changed = [...changes.entries()].sort(([a], [b]) => a.localeCompare(b));

if (hasFlag('dry-run')) {
  console.log(`Would update ${changed.length} file(s):`);

  for (const [file] of changed) {
    console.log(`  ${path.relative(root, file)}`);
  }

  process.exit(0);
}

for (const [file, content] of changed) {
  writeFileSync(file, content);
}

console.log(`Initialized ${name} from the template (${changed.length} files updated).`);

if (nextPkg.private) {
  console.log('\nPackage is still private. Before publishing, remove "private": true.');
}

console.log(`
Next steps:
  1. npm install
  2. npm run build
  3. npm test
  4. Implement src/config.ts and src/index.ts
  5. Update README.md with your plugin's behaviour
`);

function walk(dir) {
  const files = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) {
        files.push(...walk(path.join(dir, entry.name)));
      }
    } else if (entry.isFile()) {
      files.push(path.join(dir, entry.name));
    }
  }

  return files;
}

function replaceAll(value, search, replacement) {
  return value.split(search).join(replacement);
}

function toCamelCase(value) {
  const parts = value.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const [first = 'plugin', ...rest] = parts;

  return (
    first.charAt(0).toLowerCase() +
    first.slice(1) +
    rest.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('')
  );
}

function normalizeConfigKey(value) {
  const key = value.trim();

  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : toCamelCase(key);
}

function normalizeRepo(value) {
  let repo = value.trim().replace(/^git\+/, '');

  if (repo.startsWith('git@github.com:')) {
    repo = `https://github.com/${repo.slice('git@github.com:'.length)}`;
  }

  if (!/^https?:\/\//i.test(repo)) {
    repo = `https://github.com/${repo}`;
  }

  return repo.replace(/\.git$/, '').replace(/\/$/, '');
}

function githubOwner(repo) {
  try {
    const url = new URL(repo);

    return url.pathname.split('/').filter(Boolean)[0] ?? null;
  } catch {
    return null;
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function flag(name) {
  const prefix = `--${name}=`;
  const inline = argv.find((arg) => arg.startsWith(prefix));

  if (inline) {
    return inline.slice(prefix.length);
  }

  const index = argv.indexOf(`--${name}`);

  if (index >= 0) {
    const next = argv[index + 1];

    return next && !next.startsWith('--') ? next : true;
  }

  return undefined;
}

function hasFlag(name) {
  return argv.includes(`--${name}`);
}

function fail(message) {
  console.error(`template:init: ${message}`);
  process.exit(1);
}
