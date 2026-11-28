import type { CfAssessmentReport, CfCheck } from './types';
import { isRecord } from '../utils';
import { PLUGIN_NAME } from '../meta';

/** Supported assessment output formats. */
export type CfRenderFormat = 'text' | 'json' | 'markdown' | 'sarif';

/** Renders an app or space assessment. */
export function renderCfAssessment(
  report: CfAssessmentReport,
  format: CfRenderFormat = 'text'
): string {
  switch (format) {
    case 'json':
      return `${JSON.stringify(report, null, 2)}\n`;
    case 'markdown':
      return renderMarkdown(report);
    case 'sarif':
      return `${JSON.stringify(renderSarif(report), null, 2)}\n`;
    default:
      return renderText(report);
  }
}

function renderText(report: CfAssessmentReport): string {
  const subject = report.command === 'app' ? `app ${report.app ?? ''}` : 'space';
  const lines = [
    `BTP health check — ${subject}`.trim(),
    `Status: ${report.status.toUpperCase()}`,
    targetLine(report),
    '',
  ];

  for (const warning of report.target.warnings) {
    lines.push(`Warning: ${warning}`);
  }

  if (report.target.warnings.length > 0) {
    lines.push('');
  }

  for (const check of report.checks) {
    lines.push(`[${check.status}] ${check.id} — ${check.title}`);

    if (check.cause) {
      lines.push(`  ${check.cause}`);
    }

    if (check.fix) {
      lines.push(`  Fix: ${check.fix}`);
    }
  }

  if (report.command === 'space' && Array.isArray(report.details?.apps)) {
    lines.push('', 'Apps:');

    for (const app of report.details.apps) {
      if (isRecord(app)) {
        lines.push(
          `- ${String(app.name ?? 'unnamed')}: ${String(app.state ?? 'UNKNOWN')}, ` +
            `${String(app.instances ?? '?')} instance(s)`
        );
      }
    }
  }

  lines.push(
    '',
    `Summary: ${report.summary.fail} fail, ${report.summary.warn} warn, ` +
      `${report.summary.info} info, ${report.summary.pass} pass, ${report.summary.skip} skip`
  );

  return `${lines.join('\n')}\n`;
}

function renderMarkdown(report: CfAssessmentReport): string {
  const subject = report.command === 'app' ? `app \`${report.app ?? ''}\`` : 'space';
  const lines = [
    `# Cloud Foundry assessment — ${subject}`,
    '',
    `**Status:** ${report.status.toUpperCase()}`,
    '',
    '| Target | Value |',
    '| --- | --- |',
    `| API | ${report.target.apiUrl ?? 'unknown'} |`,
    `| Org | ${report.target.org ?? 'unknown'} |`,
    `| Space | ${report.target.space ?? 'unknown'} |`,
    `| Token expiry | ${report.target.tokenExpiresAt ?? 'unknown'} |`,
    '',
  ];

  for (const warning of report.target.warnings) {
    lines.push(`> Warning: ${warning}`, '');
  }

  lines.push('| Status | Check | Cause | Fix |', '| --- | --- | --- | --- |');

  for (const check of report.checks) {
    lines.push(
      `| ${check.status} | ${escapeCell(`${check.id} — ${check.title}`)} | ${escapeCell(
        check.cause ?? ''
      )} | ${escapeCell(check.fix ?? '')} |`
    );
  }

  if (report.command === 'space' && Array.isArray(report.details?.apps)) {
    lines.push('', '## Apps', '', '| App | State | Instances |', '| --- | --- | --- |');

    for (const app of report.details.apps) {
      if (isRecord(app)) {
        lines.push(
          `| ${escapeCell(String(app.name ?? 'unnamed'))} | ${escapeCell(
            String(app.state ?? 'UNKNOWN')
          )} | ${String(app.instances ?? '?')} |`
        );
      }
    }
  }

  lines.push(
    '',
    `**Summary:** ${report.summary.fail} fail, ${report.summary.warn} warn, ` +
      `${report.summary.info} info, ${report.summary.pass} pass, ${report.summary.skip} skip`
  );

  return `${lines.join('\n')}\n`;
}

function renderSarif(report: CfAssessmentReport): Record<string, unknown> {
  const results = report.checks
    .filter(
      (check) => check.status === 'fail' || check.status === 'warn' || check.status === 'info'
    )
    .map((check) => ({
      ruleId: check.id,
      level: check.status === 'fail' ? 'error' : check.status === 'warn' ? 'warning' : 'note',
      message: { text: [check.cause, check.fix].filter(Boolean).join(' ') || check.title },
      properties: { status: check.status, details: check.details ?? {} },
    }));

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: PLUGIN_NAME,
            informationUri: `https://github.com/SanjayBabuSP/${PLUGIN_NAME}`,
            rules: report.checks.map((check) => ({
              id: check.id,
              name: check.title,
              shortDescription: { text: check.title },
              helpUri: check.docs,
            })),
          },
        },
        results,
      },
    ],
  };
}

function targetLine(report: CfAssessmentReport): string {
  return `Target: ${report.target.apiUrl ?? 'unknown API'} · org ${report.target.org ?? 'unknown'} · space ${report.target.space ?? 'unknown'}`;
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** Returns true when the assessment should fail CI for the chosen threshold. */
export function failsCfAssessment(
  report: CfAssessmentReport,
  failOn: 'fail' | 'warn' = 'fail'
): boolean {
  if (report.summary.fail > 0) {
    return true;
  }

  return failOn === 'warn' && report.summary.warn > 0;
}

/** Returns the documented check IDs in report order. */
export function checkIds(report: CfAssessmentReport): string[] {
  return report.checks.map((check: CfCheck) => check.id);
}
