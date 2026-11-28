import type { DiffFinding, DiffReport, DiffSeverity } from './diff';

export type DiffFormat = 'text' | 'json' | 'markdown' | 'sarif';

const SEVERITY_ORDER: Record<DiffSeverity, number> = {
  breaking: 0,
  risky: 1,
  compatible: 2,
};

/** Renders a diff report in one of the CI-friendly output formats. */
export function renderDiffReport(report: DiffReport, format: DiffFormat): string {
  switch (format) {
    case 'json':
      return `${JSON.stringify(report, null, 2)}\n`;
    case 'markdown':
      return renderMarkdown(report);
    case 'sarif':
      return renderSarif(report);
    default:
      return renderText(report);
  }
}

/** True when the report contains at least one finding. */
export function hasChanges(report: DiffReport): boolean {
  return report.findings.length > 0;
}

function renderText(report: DiffReport): string {
  const lines = [
    `OData contract diff: ${report.baseline} → ${report.current}`,
    `Metadata versions: ${report.versions.baseline} → ${report.versions.current}`,
    '',
  ];
  const findings = sortFindings(report.findings);

  if (findings.length === 0) {
    lines.push('No contract changes detected.');
  } else {
    for (const finding of findings) {
      lines.push(
        `${finding.severity.toUpperCase().padEnd(10)} ${finding.target}: ${finding.message}`
      );
    }
  }

  lines.push(
    '',
    `Summary: ${report.summary.breaking} breaking, ${report.summary.risky} risky, ${report.summary.compatible} compatible`
  );

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: DiffReport): string {
  const lines = [
    `## OData contract diff`,
    '',
    `- Baseline: \`${report.baseline}\``,
    `- Current: \`${report.current}\``,
    `- Summary: **${report.summary.breaking} breaking**, ${report.summary.risky} risky, ${report.summary.compatible} compatible`,
    '',
    '| Severity | Target | Change |',
    '| --- | --- | --- |',
  ];

  for (const finding of sortFindings(report.findings)) {
    lines.push(
      `| ${finding.severity} | \`${escapePipes(finding.target)}\` | ${escapePipes(finding.message)} |`
    );
  }

  if (report.findings.length === 0) {
    lines.push('| — | — | No contract changes detected. |');
  }

  return `${lines.join('\n')}\n`;
}

function renderSarif(report: DiffReport): string {
  const rules = new Map<string, { id: string; name: string; level: string }>();

  for (const finding of report.findings) {
    if (!rules.has(finding.code)) {
      rules.set(finding.code, {
        id: finding.code,
        name: finding.code,
        level: sarifLevel(finding.severity),
      });
    }
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'odata-contract-diff',
            informationUri: 'https://www.npmjs.com/package/btp-health-check',
            rules: [...rules.values()].map((rule) => ({
              id: rule.id,
              name: rule.name,
              shortDescription: { text: rule.id },
              defaultConfiguration: { level: rule.level },
            })),
          },
        },
        results: sortFindings(report.findings).map((finding) => ({
          ruleId: finding.code,
          level: sarifLevel(finding.severity),
          message: { text: `${finding.target}: ${finding.message}` },
          logicalLocations: [{ fullyQualifiedName: finding.target }],
          properties: {
            baseline: report.baseline,
            current: report.current,
            severity: finding.severity,
          },
        })),
      },
    ],
  };

  return `${JSON.stringify(sarif, null, 2)}\n`;
}

function sarifLevel(severity: DiffSeverity): 'error' | 'warning' | 'note' {
  if (severity === 'breaking') {
    return 'error';
  }

  return severity === 'risky' ? 'warning' : 'note';
}

function sortFindings(findings: DiffFinding[]): DiffFinding[] {
  return [...findings].sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] ||
      left.target.localeCompare(right.target) ||
      left.code.localeCompare(right.code)
  );
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|');
}
