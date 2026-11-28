import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkI18n, failsOn, parseIssueList } from '../../src/i18n/check';
import { parseCsv, parseProperties } from '../../src/i18n/properties';
import { renderI18nReport } from '../../src/i18n/render';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'btp-i18n-'));

  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  }

  return root;
}

const FIXTURE = {
  'srv/a.cds': `@title: '{i18n>Hello}' {i18n>OnlyDefault} service A { }`,
  'webapp/view.xml': '<Text text="{i18n>XmlKey}"/>',
  'webapp/manifest.json': JSON.stringify({ 'sap.app': { title: '{{i18n>ManifestKey}}' } }),
  '_i18n/i18n.properties': `# comment
Hello=Hi
OnlyDefault=Only
Unused=Unused
Empty=
ManifestKey=Manifest
XmlKey=Xml
OnlyDefault=Duplicate
`,
  '_i18n/i18n_de.properties': 'Hello=Hallo\nUnused=Unbenutzt\nExtra=Extra\n',
};

describe('properties parsing', () => {
  it('handles comments, separators, escapes, continuations and duplicates', () => {
    const parsed = parseProperties(`# comment
! also a comment
a=1
b: two
c three
d = line \\ 
  continued
e=tab\\tvalue
f=\\u0041
g=value\\=with\\:separators
a=again
`);

    expect(parsed.entries.get('a')?.value).toBe('again');
    expect(parsed.entries.get('b')?.value).toBe('two');
    expect(parsed.entries.get('c')?.value).toBe('three');
    expect(parsed.entries.get('d')?.value).toContain('line');
    expect(parsed.entries.get('e')?.value).toBe('tab\tvalue');
    expect(parsed.entries.get('f')?.value).toBe('A');
    expect(parsed.entries.get('g')?.value).toBe('value=with:separators');
    expect(parsed.duplicates).toEqual([{ key: 'a', lines: [3, 11] }]);
  });

  it('parses CSV bundles with quoted values', () => {
    const parsed = parseCsv('key,en,de\nHello,"Hi, there",Hallo\nMulti,"Line 1\nLine 2",Zeile\n');

    expect(parsed.languages).toEqual(['en', 'de']);
    expect(parsed.entries.get('en')?.get('Hello')?.value).toBe('Hi, there');
    expect(parsed.entries.get('de')?.get('Multi')?.value).toBe('Zeile');
  });
});

describe('i18n project checks', () => {
  let root: string;

  beforeEach(() => {
    root = project(FIXTURE);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('finds missing, unused, duplicate, extra and empty keys', () => {
    const report = checkI18n({ root });

    expect(report.references).toBeGreaterThan(0);
    expect(report.summary).toMatchObject({
      missing: 4,
      unused: 2,
      duplicate: 1,
      extra: 1,
      empty: 1,
    });
    expect(report.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ issue: 'missing', key: 'XmlKey', lang: 'de' }),
        expect.objectContaining({ issue: 'unused', key: 'Unused' }),
        expect.objectContaining({ issue: 'duplicate', key: 'OnlyDefault' }),
        expect.objectContaining({ issue: 'extra', key: 'Extra', lang: 'de' }),
        expect.objectContaining({ issue: 'empty', key: 'Empty' }),
      ])
    );
  });

  it('filters languages and ignores files', () => {
    const french = checkI18n({ root, langs: ['fr'] });
    const ignored = checkI18n({ root, ignore: ['srv/a.cds', 'webapp/view.xml'] });
    const english = checkI18n({ root, langs: ['de'], defaultLang: 'en' });

    expect(french.summary.missing).toBe(0);
    expect(ignored.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ issue: 'unused', key: 'OnlyDefault' })])
    );
    expect(english.summary.missing).toBe(4);
  });

  it('uses a language bundle as baseline when no default file exists', () => {
    const withoutDefault = project({
      'srv/a.cds': '{i18n>Hello}',
      '_i18n/i18n_en.properties': 'Hello=Hi\nExtra=Only\n',
      '_i18n/i18n_de.properties': 'Hello=Hallo\nExtra=Extra\n',
    });

    try {
      const report = checkI18n({ root: withoutDefault });

      expect(report.summary.missing).toBe(0);
      expect(report.summary.extra).toBe(0);
      expect(report.summary.unused).toBe(1);
    } finally {
      rmSync(withoutDefault, { recursive: true, force: true });
    }
  });

  it('supports CSV text bundles', () => {
    const csvProject = project({
      'srv/a.cds': '{i18n>Hello}',
      '_i18n/i18n.csv': 'key,en,de\nHello,Hi,Hallo\nExtra,Extra,Extra\n',
    });

    try {
      const report = checkI18n({ root: csvProject });

      expect(report.bundles.map((bundle) => bundle.lang)).toEqual(['de', 'en']);
      expect(report.summary.missing).toBe(0);
    } finally {
      rmSync(csvProject, { recursive: true, force: true });
    }
  });

  it('returns a pass report for a clean project', () => {
    const clean = project({
      'srv/a.cds': '{i18n>Hello}',
      '_i18n/i18n.properties': 'Hello=Hi\n',
      '_i18n/i18n_de.properties': 'Hello=Hallo\n',
    });

    try {
      const report = checkI18n({ root: clean });

      expect(report.findings).toEqual([]);
      expect(failsOn(report, ['missing'])).toBe(false);
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }
  });

  it('fails on selected issues and parses fail-on lists', () => {
    const report = checkI18n({ root });

    expect(parseIssueList(undefined)).toEqual(['missing', 'duplicate']);
    expect(parseIssueList('missing,unknown,unused')).toEqual(['missing', 'unused']);
    expect(failsOn(report, ['missing'])).toBe(true);
    expect(failsOn(report, ['empty'])).toBe(true);
  });

  it('renders text, JSON and Markdown', () => {
    const report = checkI18n({ root });

    expect(renderI18nReport(report, 'text')).toContain('i18n check');
    expect(JSON.parse(renderI18nReport(report, 'json'))).toMatchObject({ tool: 'cds-i18n-check' });
    expect(renderI18nReport(report, 'markdown')).toContain('| Issue | Language | Key | Location |');
  });

  it('throws for a nonexistent root', () => {
    expect(() => checkI18n({ root: path.join(root, 'missing') })).toThrow(/Cannot scan/);
  });
});
