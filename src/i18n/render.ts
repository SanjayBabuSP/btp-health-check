import type { I18nFinding, I18nReport } from './check';

export type I18nFormat = 'text' | 'json' | 'markdown';

const ICONS: Record<I18nFinding['issue'], string> = {
  missing: '✖',
  duplicate: '✖',
  unused: '⚠',
  extra: '⚠',
  empty: '⚠',
};

/** Renders an i18n consistency report. */
export function renderI18nReport(report: I18nReport, format: I18nFormat): string {
  if (format === 'json') {
    return `${JSON.stringify(report, null, 2)}\n`;
  }

  if (format === 'markdown') {
    return renderMarkdown(report);
  }

  const lines = [`i18n check: ${report.root}`, ''];

  for (const finding of report.findings) {
    const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
    const language = finding.lang ? ` ${finding.lang}` : '';
    lines.push(
      `${ICONS[finding.issue]} ${finding.issue.padEnd(9)}${language.padEnd(5)} ${finding.key.padEnd(
        28
      )} ${location}`
    );
  }

  if (report.findings.length === 0) {
    lines.push('No i18n problems found.');
  }

  lines.push(
    '',
    `Summary: ${report.summary.missing} missing, ${report.summary.duplicate} duplicate, ${report.summary.extra} extra, ${report.summary.unused} unused, ${report.summary.empty} empty`
  );
  lines.push(
    `Bundles: ${report.bundles.length}, references: ${report.references} (${report.bundles
      .map((bundle) => `${bundle.file}${bundle.lang ? ` [${bundle.lang}]` : ''}`)
      .join(', ')})`
  );

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: I18nReport): string {
  const lines = [
    '## i18n check',
    '',
    `- Root: \`${report.root}\``,
    `- References: ${report.references}`,
    `- Bundles: ${report.bundles.length}`,
    `- Summary: ${report.summary.missing} missing, ${report.summary.duplicate} duplicate, ${report.summary.extra} extra, ${report.summary.unused} unused, ${report.summary.empty} empty`,
    '',
    '| Issue | Language | Key | Location |',
    '| --- | --- | --- | --- |',
  ];

  for (const finding of report.findings) {
    lines.push(
      `| ${finding.issue} | ${finding.lang ?? ''} | \`${escapePipes(finding.key)}\` | ${
        finding.file
      }${finding.line ? `:${finding.line}` : ''} |`
    );
  }

  if (report.findings.length === 0) {
    lines.push('| — | — | — | No i18n problems found. |');
  }

  return `${lines.join('\n')}\n`;
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|');
}
