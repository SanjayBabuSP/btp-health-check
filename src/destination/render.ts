import type { DestinationCheck, DestinationReport } from './types';

export type DestinationFormat = 'text' | 'json' | 'markdown';

const ICONS: Record<DestinationCheck['status'], string> = {
  pass: '✔',
  warn: '⚠',
  fail: '✖',
  skip: '–',
};

/** Renders a destination diagnosis report. */
export function renderDestinationReport(
  report: DestinationReport,
  format: DestinationFormat
): string {
  if (format === 'json') {
    return `${JSON.stringify(report, null, 2)}\n`;
  }

  if (format === 'markdown') {
    return renderMarkdown(report);
  }

  const lines = [
    `Destination health check: ${report.destination}`,
    `Overall status: ${report.status.toUpperCase()}`,
    '',
  ];

  for (const check of report.checks) {
    lines.push(`${ICONS[check.status]} ${check.title}`);

    if (check.cause) {
      lines.push(`   Cause: ${check.cause}`);
    }

    if (check.fix) {
      lines.push(`   Fix:   ${check.fix}`);
    }

    if (check.docs) {
      lines.push(`   Docs:  ${check.docs}`);
    }
  }

  lines.push(
    '',
    `Summary: ${report.summary.pass} passed, ${report.summary.warn} warnings, ${report.summary.fail} failed, ${report.summary.skip} skipped`
  );

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: DestinationReport): string {
  const lines = [
    '## Destination health check',
    '',
    `- Destination: \`${report.destination}\``,
    `- Status: **${report.status}**`,
    `- Checks: ${report.summary.pass} passed, ${report.summary.warn} warnings, ${report.summary.fail} failed, ${report.summary.skip} skipped`,
    '',
    '| Status | Check | Cause | Fix |',
    '| --- | --- | --- | --- |',
  ];

  for (const check of report.checks) {
    lines.push(
      `| ${check.status} | ${escapePipes(check.title)} | ${escapePipes(check.cause ?? '')} | ${escapePipes(check.fix ?? '')} |`
    );
  }

  return `${lines.join('\n')}\n`;
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
