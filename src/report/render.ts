import type { Report, ReportFinding } from './types';

/** Formats accepted by the shared report renderers. */
export type ReportFormat = 'text' | 'json' | 'markdown' | 'sarif' | 'llm';

/** Maximum size of the AI-chat renderer. */
export const LLM_MAX_CHARS = 6000;

/** Renders the versioned envelope in one of the shared formats. */
export function renderReport(report: Report, format: ReportFormat): string {
  switch (format) {
    case 'json':
      return renderReportJson(report);
    case 'sarif':
      return renderSarif(report);
    case 'llm':
      return renderLlm(report);
    case 'markdown':
      return renderReportMarkdown(report);
    default:
      return renderReportText(report);
  }
}

/** Serializes the envelope as JSON. */
export function renderReportJson(report: Report): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** Renders failing, warning and informational findings as SARIF 2.1.0. */
export function renderSarif(report: Report): string {
  const findings = report.findings.filter((finding) =>
    ['fail', 'warn', 'info'].includes(finding.status)
  );
  const rules = new Map<string, ReportFinding>();

  for (const finding of findings) {
    if (!rules.has(finding.id)) {
      rules.set(finding.id, finding);
    }
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: report.tool,
            version: report.version,
            informationUri: 'https://www.npmjs.com/package/btp-health-check',
            rules: [...rules.values()].map((finding) => ({
              id: finding.id,
              name: finding.title,
              shortDescription: { text: finding.title },
              helpUri: finding.docs,
              defaultConfiguration: { level: sarifLevel(finding.status) },
            })),
          },
        },
        results: findings.map((finding) => ({
          ruleId: finding.id,
          level: sarifLevel(finding.status),
          message: {
            text: [finding.cause, finding.fix].filter(Boolean).join(' ') || finding.title,
          },
          ...(finding.location
            ? {
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: finding.location.file },
                      region: {
                        startLine: finding.location.line ?? 1,
                        startColumn: finding.location.column ?? 1,
                      },
                    },
                  },
                ],
              }
            : {}),
          properties: {
            status: finding.status,
            confidence: finding.confidence,
            requires: finding.requires,
            evidence: finding.evidence,
            next: finding.next,
          },
        })),
      },
    ],
  };

  return `${JSON.stringify(sarif, null, 2)}\n`;
}

/** Renders a compact Markdown report for pasting into an AI chat. */
export function renderLlm(report: Report): string {
  const lines = [
    `# btp-health-check ${report.command}${report.subject ? `: ${report.subject}` : ''}`,
    `Status: ${report.status.toUpperCase()}`,
    targetLine(report),
    summaryLine(report),
    '',
  ].filter((line): line is string => line !== undefined);
  const failing = report.findings.filter((finding) => finding.status === 'fail');
  const warning = report.findings.filter((finding) => finding.status === 'warn');

  if (failing.length === 0 && warning.length === 0) {
    lines.push('No failing or warning findings.');
  }

  appendGroup(lines, 'Failures', failing);
  appendGroup(lines, 'Warnings', warning);

  const body = lines.join('\n').trimEnd();

  if (body.length <= LLM_MAX_CHARS) {
    return `${body}\n`;
  }

  const note = '\n\n_Truncated: the report is larger than the AI-chat limit._\n';
  const room = Math.max(0, LLM_MAX_CHARS - note.length);

  return `${body.slice(0, room).trimEnd()}${note}`;
}

/** Renders the envelope as generic Markdown (used when a tool has no own renderer). */
export function renderReportMarkdown(report: Report): string {
  const lines = [
    `# btp-health-check ${report.command}${report.subject ? `: ${report.subject}` : ''}`,
    '',
    `- Status: **${report.status}**`,
    `- Version: ${report.version}`,
    `- Generated: ${report.generatedAt}`,
    targetLine(report) ? `- ${targetLine(report)}` : '',
    `- Summary: ${summaryLine(report)}`,
    '',
    '| Status | ID | Title | Cause | Fix |',
    '| --- | --- | --- | --- | --- |',
  ].filter((line): line is string => line !== undefined && line !== '');

  for (const finding of report.findings) {
    lines.push(
      `| ${finding.status} | \`${escapeMarkdown(finding.id)}\` | ${escapeMarkdown(
        finding.title
      )} | ${escapeMarkdown(finding.cause ?? '')} | ${escapeMarkdown(finding.fix ?? '')} |`
    );
  }

  if (report.findings.length === 0) {
    lines.push('| pass | — | No findings. | — | — |');
  }

  return `${lines.join('\n')}\n`;
}

/** Renders the envelope as generic terminal text. */
export function renderReportText(report: Report): string {
  const lines = [
    `btp-health-check ${report.command}${report.subject ? `: ${report.subject}` : ''}`,
    `Status: ${report.status.toUpperCase()}`,
    targetLine(report),
    '',
  ].filter((line): line is string => line !== undefined);

  for (const finding of report.findings) {
    lines.push(`[${finding.status}] ${finding.id} — ${finding.title}`);

    if (finding.cause) {
      lines.push(`  ${finding.cause}`);
    }

    if (finding.fix) {
      lines.push(`  Fix: ${finding.fix}`);
    }
  }

  lines.push('', `Summary: ${summaryLine(report)}`);

  return `${lines.join('\n')}\n`;
}

function appendGroup(lines: string[], title: string, findings: ReportFinding[]): void {
  if (findings.length === 0) {
    return;
  }

  lines.push(`## ${title}`);

  for (const finding of findings) {
    lines.push(`- **${finding.id}** — ${finding.title}`);

    if (finding.cause) {
      lines.push(`  Cause: ${finding.cause}`);
    }

    if (finding.fix) {
      lines.push(`  Fix: ${finding.fix}`);
    }

    if (finding.evidence !== undefined && Object.keys(finding.evidence).length > 0) {
      lines.push(`  Evidence: ${truncateText(JSON.stringify(finding.evidence), 400)}`);
    }

    if (finding.next !== undefined && finding.next.length > 0) {
      lines.push(`  Next: ${finding.next.map((entry) => `\`${entry}\``).join(', ')}`);
    }

    if (finding.requires) {
      lines.push(`  Requires: ${finding.requires}`);
    }

    if (finding.docs) {
      lines.push(`  Docs: ${finding.docs}`);
    }
  }

  lines.push('');
}

function targetLine(report: Report): string | undefined {
  if (!report.target) {
    return undefined;
  }

  const parts = [
    report.target.apiUrl ? `API ${report.target.apiUrl}` : undefined,
    report.target.org ? `org ${report.target.org}` : undefined,
    report.target.space ? `space ${report.target.space}` : undefined,
    report.target.user ? `user ${report.target.user}` : undefined,
  ].filter((entry): entry is string => entry !== undefined);

  return parts.length > 0 ? `Target: ${parts.join(' · ')}` : undefined;
}

function summaryLine(report: Report): string {
  return (
    `${report.summary.fail} fail, ${report.summary.warn} warn, ` +
    `${report.summary.info} info, ${report.summary.pass} pass, ${report.summary.skip} skip`
  );
}

function sarifLevel(status: ReportFinding['status']): 'error' | 'warning' | 'note' {
  if (status === 'fail') {
    return 'error';
  }

  return status === 'warn' ? 'warning' : 'note';
}

function truncateText(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function escapeMarkdown(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
