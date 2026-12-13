import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../utils';

const SKIPPED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'dist',
  'dist-test',
  'coverage',
  '_out',
  '.cache',
]);
const TEXT_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.ts',
  '.cts',
  '.mts',
  '.cds',
  '.json',
  '.yaml',
  '.yml',
  '.md',
  '.properties',
]);
const MAX_TEXT_BYTES = 512 * 1024;
const MAX_FILES = 5000;

/** A CAP project loaded from disk for static audit checks. */
export interface AuditProject {
  root: string;
  packageJson: Record<string, unknown>;
  packageLock?: Record<string, unknown>;
  gitignore: string;
  files: string[];
  text: Map<string, string>;
  cdsFiles: string[];
  sourceFiles: string[];
  appRouterFiles: string[];
  mtaFiles: string[];
  testFiles: string[];
  ciFiles: string[];
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
  engines?: Record<string, unknown>;
  cds?: Record<string, unknown>;
  warnings: string[];
}

/** Loads a CAP project or throws when the directory is not a CAP project. */
export function loadAuditProject(root: string): AuditProject {
  const resolved = path.resolve(root);
  const packageFile = path.join(resolved, 'package.json');

  if (!existsSync(packageFile)) {
    throw new Error(`No CAP project detected in ${resolved}: package.json is missing.`);
  }

  const parsed = readJsonFile(packageFile);
  const packageJson = isRecord(parsed) ? parsed : undefined;

  if (!packageJson) {
    throw new Error(`Invalid package.json in ${resolved}.`);
  }

  const files = walkFiles(resolved);
  const text = new Map<string, string>();
  const warnings: string[] = [];

  if (files.length >= MAX_FILES) {
    warnings.push(`Stopped after ${MAX_FILES} files; the project may be larger than expected.`);
  }

  for (const file of files) {
    if (
      !TEXT_EXTENSIONS.has(path.extname(file).toLowerCase()) ||
      file.endsWith('package-lock.json') ||
      file.endsWith('npm-shrinkwrap.json') ||
      file.endsWith('.cdsrc-private.json') ||
      file.endsWith('default-env.json') ||
      file.endsWith('.env')
    ) {
      continue;
    }

    const full = path.join(resolved, file);

    try {
      if (statSync(full).size > MAX_TEXT_BYTES) {
        warnings.push(`Skipped ${file}: file is larger than ${MAX_TEXT_BYTES} bytes.`);
        continue;
      }

      text.set(file, readFileSync(full, 'utf8'));
    } catch {
      warnings.push(`Could not read ${file}.`);
    }
  }

  const dependencies = stringMap(packageJson.dependencies);
  const devDependencies = stringMap(packageJson.devDependencies);
  const scripts = stringMap(packageJson.scripts);
  const engines = isRecord(packageJson.engines) ? packageJson.engines : undefined;
  const cds = isRecord(packageJson.cds) ? packageJson.cds : undefined;
  const cdsFiles = files.filter((file) => file.endsWith('.cds'));
  const hasCapMarker =
    Boolean(dependencies['@sap/cds'] ?? devDependencies['@sap/cds']) ||
    cds !== undefined ||
    cdsFiles.length > 0 ||
    existsSync(path.join(resolved, '.cdsrc.json')) ||
    existsSync(path.join(resolved, '.cdsrc-private.json'));

  if (!hasCapMarker) {
    throw new Error(
      `No CAP project detected in ${resolved}: add @sap/cds, cds configuration or .cds files.`
    );
  }

  const lockName = ['package-lock.json', 'npm-shrinkwrap.json'].find((name) =>
    existsSync(path.join(resolved, name))
  );
  const packageLock = lockName ? readJsonFile(path.join(resolved, lockName)) : undefined;

  if (lockName && packageLock === undefined) {
    warnings.push(`Could not parse ${lockName}.`);
  }

  const gitignoreFile = path.join(resolved, '.gitignore');
  const gitignore = existsSync(gitignoreFile) ? readFileSync(gitignoreFile, 'utf8') : '';

  return {
    root: resolved,
    packageJson,
    packageLock: isRecord(packageLock) ? packageLock : undefined,
    gitignore,
    files,
    text,
    cdsFiles,
    sourceFiles: files.filter((file) => /\.(?:c|m)?[jt]s$/i.test(file)),
    appRouterFiles: files.filter((file) => path.basename(file) === 'xs-app.json'),
    mtaFiles: files.filter((file) => /^mta\.ya?ml$/i.test(path.basename(file))),
    testFiles: files.filter(isTestFile),
    ciFiles: files.filter(isCiFile),
    dependencies,
    devDependencies,
    scripts,
    engines,
    cds,
    warnings,
  };
}

/** Returns all source text for a project, optionally filtered by file predicate. */
export function projectText(
  project: AuditProject,
  predicate: (file: string) => boolean = () => true
): Array<{ file: string; text: string }> {
  return [...project.text.entries()]
    .filter(([file]) => predicate(file))
    .map(([file, text]) => ({ file, text }));
}

/** Tests whether a path is ignored by the project's .gitignore. */
export function isGitIgnored(project: AuditProject, relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/');

  for (const raw of project.gitignore.split(/\r?\n/)) {
    const line = raw.trim();

    if (!line || line.startsWith('#')) {
      continue;
    }

    const pattern = line.startsWith('!') ? line.slice(1) : line;

    if (pattern.startsWith('/')) {
      if (globMatch(normalized, pattern.slice(1))) {
        return !line.startsWith('!');
      }
      continue;
    }

    if (globMatch(normalized, pattern) || globMatch(path.basename(normalized), pattern)) {
      return !line.startsWith('!');
    }
  }

  return false;
}

/** Returns the 1-based line number of an index in text. */
export function lineAt(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split('\n').length;
}

function walkFiles(root: string): string[] {
  const files: string[] = [];

  const visit = (dir: string): void => {
    if (files.length >= MAX_FILES) {
      return;
    }

    const entries = (() => {
      try {
        return readdirSync(dir, { withFileTypes: true });
      } catch {
        return [];
      }
    })();

    for (const entry of entries) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) {
          visit(full);
        }
        continue;
      }

      if (entry.isFile()) {
        files.push(path.relative(root, full).replace(/\\/g, '/'));
      }
    }
  };

  visit(root);
  return files.sort();
}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function stringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([key, entry]) => [key, entry])
  );
}

function isTestFile(file: string): boolean {
  const normalized = file.replace(/\\/g, '/');
  return (
    normalized.startsWith('test/') ||
    normalized.startsWith('tests/') ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(normalized)
  );
}

function isCiFile(file: string): boolean {
  const normalized = file.replace(/\\/g, '/');
  return (
    normalized.startsWith('.github/workflows/') ||
    normalized === '.gitlab-ci.yml' ||
    normalized === 'azure-pipelines.yml' ||
    normalized === 'Jenkinsfile'
  );
}

function globMatch(value: string, pattern: string): boolean {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`).test(value);
}
