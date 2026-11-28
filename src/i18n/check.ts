import { readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { parseCsv, parseProperties, type ParsedProperties } from './properties';

export type I18nIssue = 'missing' | 'unused' | 'duplicate' | 'extra' | 'empty';

export interface I18nFinding {
  severity: 'error' | 'warning';
  issue: I18nIssue;
  key: string;
  lang?: string;
  file: string;
  line?: number;
  message: string;
}

export interface I18nBundle {
  file: string;
  lang?: string;
  keys: number;
}

export interface I18nReport {
  tool: 'cds-i18n-check';
  generatedAt: string;
  root: string;
  references: number;
  bundles: I18nBundle[];
  findings: I18nFinding[];
  summary: Record<I18nIssue, number> & { total: number };
}

export interface I18nOptions {
  root?: string;
  langs?: string[];
  defaultLang?: string;
  ignore?: string[];
}

interface Reference {
  key: string;
  file: string;
  line: number;
}

interface Bundle {
  file: string;
  lang?: string;
  entries: Map<string, { value: string; line: number }>;
  duplicates: Array<{ key: string; lines: number[] }>;
}

interface BundleGroup {
  dir: string;
  bundles: Bundle[];
}

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-test',
  'coverage',
  '_out',
  'gen',
  '.cache',
]);

const KEY_PATTERN = /\{i18n>([^}\s]+)\}/g;
const BARE_KEY_PATTERN = /\bi18n>([A-Za-z0-9_.-]+)/g;

/** Scans a CAP/UI5 project and checks every language bundle for consistency. */
export function checkI18n(options: I18nOptions = {}): I18nReport {
  const root = path.resolve(options.root ?? process.cwd());
  const files = walk(root);
  const references = collectReferences(root, files, options.ignore ?? []);
  const groups = collectBundles(root, files);
  const findings: I18nFinding[] = [];
  const referenced = new Set(references.map((reference) => reference.key));
  const defaultLang = options.defaultLang ?? 'en';
  const selectedLangs = new Set((options.langs ?? []).map(normalizeLanguage));

  for (const group of groups) {
    const baseline = chooseBaseline(group.bundles, defaultLang);

    if (!baseline) {
      continue;
    }

    const baselineKeys = baseline.entries;
    const bundles = group.bundles;

    for (const reference of references) {
      if (!baselineKeys.has(reference.key)) {
        findings.push({
          severity: 'error',
          issue: 'missing',
          key: reference.key,
          lang: baseline.lang,
          file: reference.file,
          line: reference.line,
          message: `Key "${reference.key}" is used but missing from ${baseline.file}.`,
        });
      }
    }

    for (const bundle of bundles) {
      if (bundle === baseline || !bundle.lang) {
        continue;
      }

      if (selectedLangs.size > 0 && !selectedLangs.has(normalizeLanguage(bundle.lang))) {
        continue;
      }

      for (const key of baselineKeys.keys()) {
        if (!bundle.entries.has(key)) {
          findings.push({
            severity: 'error',
            issue: 'missing',
            key,
            lang: bundle.lang,
            file: bundle.file,
            message: `Key "${key}" is missing in language "${bundle.lang}".`,
          });
        }
      }

      for (const key of bundle.entries.keys()) {
        if (!baselineKeys.has(key)) {
          findings.push({
            severity: 'warning',
            issue: 'extra',
            key,
            lang: bundle.lang,
            file: bundle.file,
            line: bundle.entries.get(key)?.line,
            message: `Key "${key}" exists only in language "${bundle.lang}".`,
          });
        }
      }
    }

    for (const key of baselineKeys.keys()) {
      if (!referenced.has(key)) {
        findings.push({
          severity: 'warning',
          issue: 'unused',
          key,
          lang: baseline.lang,
          file: baseline.file,
          line: baselineKeys.get(key)?.line,
          message: `Key "${key}" is defined but never referenced.`,
        });
      }

      if (baselineKeys.get(key)?.value === '') {
        findings.push({
          severity: 'warning',
          issue: 'empty',
          key,
          lang: baseline.lang,
          file: baseline.file,
          line: baselineKeys.get(key)?.line,
          message: `Key "${key}" has an empty value.`,
        });
      }
    }

    for (const bundle of bundles) {
      for (const duplicate of bundle.duplicates) {
        findings.push({
          severity: 'error',
          issue: 'duplicate',
          key: duplicate.key,
          lang: bundle.lang,
          file: bundle.file,
          line: duplicate.lines[0],
          message: `Key "${duplicate.key}" is defined ${duplicate.lines.length} times (lines ${duplicate.lines.join(', ')}).`,
        });
      }
    }
  }

  const summary = {
    missing: count(findings, 'missing'),
    unused: count(findings, 'unused'),
    duplicate: count(findings, 'duplicate'),
    extra: count(findings, 'extra'),
    empty: count(findings, 'empty'),
    total: findings.length,
  };

  return {
    tool: 'cds-i18n-check',
    generatedAt: new Date().toISOString(),
    root,
    references: references.length,
    bundles: groups.flatMap((group) =>
      group.bundles.map((bundle) => ({
        file: bundle.file,
        lang: bundle.lang,
        keys: bundle.entries.size,
      }))
    ),
    findings: findings.sort(
      (left, right) =>
        issueOrder(left.issue) - issueOrder(right.issue) ||
        left.file.localeCompare(right.file) ||
        (left.line ?? 0) - (right.line ?? 0)
    ),
    summary,
  };
}

/** Returns true when any finding matches the requested CI issue list. */
export function failsOn(report: I18nReport, issues: I18nIssue[]): boolean {
  return report.findings.some((finding) => issues.includes(finding.issue));
}

/** Parses a comma-separated --fail-on list. */
export function parseIssueList(value: string | undefined): I18nIssue[] {
  if (!value) {
    return ['missing', 'duplicate'];
  }

  const known: I18nIssue[] = ['missing', 'unused', 'duplicate', 'extra', 'empty'];

  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry): entry is I18nIssue => known.includes(entry as I18nIssue));
}

function collectReferences(root: string, files: string[], ignore: string[]): Reference[] {
  const references: Reference[] = [];
  const ignoreSet = new Set(ignore);

  for (const file of files) {
    const basename = path.basename(file);
    const extension = path.extname(file);

    if (extension !== '.cds' && extension !== '.xml' && !(basename === 'manifest.json')) {
      continue;
    }

    const relative = relativePath(root, file);

    if (ignoreSet.has(relative)) {
      continue;
    }

    const text = readFileSafe(file);

    if (text === undefined) {
      continue;
    }

    for (const pattern of [KEY_PATTERN, BARE_KEY_PATTERN]) {
      pattern.lastIndex = 0;

      for (const match of text.matchAll(pattern)) {
        const key = match[1];

        if (!key || /[{}<>$]/.test(key)) {
          continue;
        }

        references.push({
          key,
          file: relative,
          line: lineAt(text, match.index ?? 0),
        });
      }
    }
  }

  const uniqueReferences = new Map<string, Reference>();

  for (const reference of references) {
    uniqueReferences.set(`${reference.file}:${reference.line}:${reference.key}`, reference);
  }

  return [...uniqueReferences.values()];
}

function collectBundles(root: string, files: string[]): BundleGroup[] {
  const groups = new Map<string, Bundle[]>();

  for (const file of files) {
    const extension = path.extname(file);
    const relative = relativePath(root, file);
    const segments = relative.split('/');
    const inI18nFolder = segments
      .slice(0, -1)
      .some((segment) => segment === 'i18n' || segment === '_i18n');

    if (!inI18nFolder) {
      continue;
    }

    if (extension === '.properties') {
      const parsed = parseProperties(readFileSafe(file) ?? '');
      pushBundle(groups, path.dirname(relative), {
        file: relative,
        lang: languageFromFile(file),
        entries: parsed.entries,
        duplicates: parsed.duplicates,
      });
    } else if (extension === '.csv') {
      const parsed = parseCsv(readFileSafe(file) ?? '');

      for (const language of parsed.languages) {
        pushBundle(groups, path.dirname(relative), {
          file: relative,
          lang: normalizeLanguage(language),
          entries: parsed.entries.get(language) ?? new Map(),
          duplicates: [],
        });
      }
    }
  }

  return [...groups.entries()]
    .map(([dir, bundles]) => ({ dir, bundles: bundles.sort(compareBundles) }))
    .sort((left, right) => left.dir.localeCompare(right.dir));
}

function pushBundle(groups: Map<string, Bundle[]>, dir: string, bundle: Bundle): void {
  groups.set(dir, [...(groups.get(dir) ?? []), bundle]);
}

function chooseBaseline(bundles: Bundle[], defaultLang: string): Bundle | undefined {
  return (
    bundles.find((bundle) => bundle.lang === undefined) ??
    bundles.find((bundle) => bundle.lang === normalizeLanguage(defaultLang)) ??
    bundles[0]
  );
}

function languageFromFile(file: string): string | undefined {
  const base = path.basename(file, path.extname(file));

  if (base === 'i18n' || base === 'texts') {
    return undefined;
  }

  const prefixed = base.match(/^(?:i18n|texts)[._-](.+)$/i);

  if (prefixed?.[1]) {
    return normalizeLanguage(prefixed[1]);
  }

  if (/^[a-z]{2}(?:[_-][A-Za-z]{2,4})?$/i.test(base)) {
    return normalizeLanguage(base);
  }

  return undefined;
}

function normalizeLanguage(value: string): string {
  return value.replace(/_/g, '-').toLowerCase();
}

function compareBundles(left: Bundle, right: Bundle): number {
  return (left.lang ?? '').localeCompare(right.lang ?? '');
}

function walk(root: string): string[] {
  const files: string[] = [];

  const visit = (dir: string): void => {
    let entries: Dirent[];

    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) {
          visit(path.join(dir, entry.name));
        }
      } else if (entry.isFile()) {
        files.push(path.join(dir, entry.name));
      }
    }
  };

  try {
    if (!statSync(root).isDirectory()) {
      throw new Error(`Not a directory: ${root}`);
    }
  } catch (error) {
    throw new Error(
      `Cannot scan ${root}: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  visit(root);
  return files.sort();
}

function readFileSafe(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function relativePath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

function lineAt(text: string, index: number): number {
  let line = 1;

  for (let position = 0; position < index; position += 1) {
    if (text[position] === '\n') {
      line += 1;
    }
  }

  return line;
}

function count(findings: I18nFinding[], issue: I18nIssue): number {
  return findings.filter((finding) => finding.issue === issue).length;
}

function issueOrder(issue: I18nIssue): number {
  return ['duplicate', 'missing', 'extra', 'unused', 'empty'].indexOf(issue);
}

/** Re-exported for renderers that need the parsed shape. */
export type { ParsedProperties };
