import type { DriftReport } from './types';

export type DriftFormat = 'text' | 'json' | 'markdown' | 'html';

/** Renders a CF drift comparison. */
export function renderDriftReport(report: DriftReport, format: DriftFormat): string {
  switch (format) {
    case 'json':
      return `${JSON.stringify(report, null, 2)}\n`;
    case 'markdown':
      return renderMarkdown(report);
    case 'html':
      return renderHtml(report);
    default:
      return renderText(report);
  }
}

function renderText(report: DriftReport): string {
  const lines = [`CF drift: ${report.left} → ${report.right}`, ''];

  for (const finding of report.findings) {
    const marker = finding.expected ? 'EXPECTED' : finding.kind.toUpperCase();
    const delta =
      finding.kind === 'changed'
        ? `${finding.left ?? '∅'} → ${finding.right ?? '∅'}`
        : finding.kind === 'added'
          ? finding.right
          : finding.left;
    lines.push(
      `${marker.padEnd(9)} ${finding.path}${delta ? `: ${delta}` : ''}${
        finding.reason ? ` (${finding.reason})` : ''
      }`
    );
  }

  if (report.findings.length === 0) {
    lines.push('No drift detected.');
  }

  lines.push(
    '',
    `Summary: ${report.summary.added} added, ${report.summary.removed} removed, ${report.summary.changed} changed, ${report.summary.expected} expected, ${report.summary.unexpected} unexpected`
  );

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: DriftReport): string {
  const lines = [
    '## Cloud Foundry drift report',
    '',
    `- Left: \`${report.left}\``,
    `- Right: \`${report.right}\``,
    `- Summary: ${report.summary.added} added, ${report.summary.removed} removed, ${report.summary.changed} changed, **${report.summary.unexpected} unexpected**`,
    '',
    '| Kind | Path | Left | Right | Expected |',
    '| --- | --- | --- | --- | --- |',
  ];

  for (const finding of report.findings) {
    lines.push(
      `| ${finding.kind} | \`${escapePipes(finding.path)}\` | ${escapePipes(
        finding.left ?? ''
      )} | ${escapePipes(finding.right ?? '')} | ${
        finding.expected ? `yes (${escapePipes(finding.reason ?? '')})` : 'no'
      } |`
    );
  }

  if (report.findings.length === 0) {
    lines.push('| — | — | — | — | No drift detected. |');
  }

  return `${lines.join('\n')}\n`;
}

function renderHtml(report: DriftReport): string {
  const rows = report.findings
    .map(
      (finding) => `<tr class="${finding.expected ? 'expected' : 'unexpected'}">
  <td>${escapeHtml(finding.kind)}</td>
  <td><code>${escapeHtml(finding.path)}</code></td>
  <td>${escapeHtml(finding.left ?? '')}</td>
  <td>${escapeHtml(finding.right ?? '')}</td>
  <td>${finding.expected ? escapeHtml(finding.reason ?? 'expected') : 'no'}</td>
</tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>CF drift: ${escapeHtml(report.left)} → ${escapeHtml(report.right)}</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;color:#1d2329}
table{border-collapse:collapse;width:100%}
th,td{border:1px solid #d8dee4;padding:.45rem .6rem;text-align:left;vertical-align:top}
th{background:#f6f8fa}
tr.unexpected td{background:#fff5f5}
tr.expected td{color:#57606a}
code{font-family:ui-monospace,monospace}
</style>
</head>
<body>
<h1>Cloud Foundry drift report</h1>
<p><strong>${escapeHtml(report.left)}</strong> → <strong>${escapeHtml(report.right)}</strong></p>
<p>${report.summary.added} added, ${report.summary.removed} removed, ${report.summary.changed} changed, ${report.summary.unexpected} unexpected.</p>
<table>
<thead><tr><th>Kind</th><th>Path</th><th>Left</th><th>Right</th><th>Expected</th></tr></thead>
<tbody>
${rows || '<tr><td colspan="5">No drift detected.</td></tr>'}
</tbody>
</table>
</body>
</html>
`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
