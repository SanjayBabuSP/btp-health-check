import type { Application, Request, RequestHandler, Response } from 'express';
import type { PluginConfig } from '../config';
import type { CdsRuntime } from '../types';
import { LOG_NAMESPACE, PLUGIN_NAME } from '../meta';
import { errorMessage } from '../utils';
import { scanProject, type ProjectHealthReport } from './project';

/** Creates the Express handler that serves the project health report. */
export function createHealthHandler(cds: CdsRuntime): RequestHandler {
  return (req: Request, res: Response): void => {
    void respond(cds, req, res);
  };
}

/** Installs the health endpoint when configuration and profile allow it. */
export function installHealthEndpoint(
  cds: CdsRuntime,
  app: Application,
  config: PluginConfig
): boolean {
  if (!config.healthEndpoint) {
    return false;
  }

  const production = process.env.NODE_ENV === 'production' || cds.env?.production === true;

  if (production && !config.exposeHealthInProduction) {
    cds
      .log(LOG_NAMESPACE)
      .debug(
        `[${PLUGIN_NAME}] health endpoint disabled in production; set exposeHealthInProduction to override`
      );
    return false;
  }

  app.get(config.healthEndpoint, createHealthHandler(cds));
  cds
    .log(LOG_NAMESPACE)
    .info(`[${PLUGIN_NAME}] health endpoint available at ${config.healthEndpoint}`);
  return true;
}

async function respond(cds: CdsRuntime, req: Request, res: Response): Promise<void> {
  try {
    const report = await scanProject(cds.root ?? process.cwd(), { cds });
    const url = new URL(req.url, 'http://localhost');
    const wantsHtml =
      !url.searchParams.has('format') && String(req.headers.accept ?? '').includes('text/html');

    res.statusCode = 200;
    res.setHeader('Cache-Control', 'no-store');

    if (wantsHtml) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(renderHtml(report));
    } else {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(`${JSON.stringify(report, null, 2)}\n`);
    }
  } catch (error) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      `${JSON.stringify(
        { tool: 'btp-health-check', status: 'fail', error: errorMessage(error) },
        null,
        2
      )}\n`
    );
  }
}

function renderHtml(report: ProjectHealthReport): string {
  const rows = report.checks
    .map(
      (check) => `<tr class="${check.status}">
  <td>${escapeHtml(check.name)}</td>
  <td>${check.status}</td>
  <td>${check.findings}</td>
</tr>`
    )
    .join('\n');
  const i18nRows = report.i18n.findings
    .slice(0, 100)
    .map(
      (finding) => `<tr class="${finding.severity}">
  <td>${finding.severity}</td>
  <td><code>${escapeHtml(finding.key)}</code></td>
  <td>${escapeHtml(finding.lang ?? '')}</td>
  <td>${escapeHtml(finding.file)}${finding.line ? `:${finding.line}` : ''}</td>
</tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>btp-health-check</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;color:#1d2329}
table{border-collapse:collapse;margin:1rem 0;min-width:32rem}
th,td{border:1px solid #d8dee4;padding:.45rem .6rem;text-align:left}
th{background:#f6f8fa}
tr.fail td,tr.error td{background:#fff5f5}
tr.warn td,tr.warning td{background:#fff8c5}
code{font-family:ui-monospace,monospace}
</style>
</head>
<body>
<h1>btp-health-check</h1>
<p>Project <strong>${escapeHtml(report.root)}</strong> — status <strong>${escapeHtml(report.status)}</strong>.</p>
<table>
<thead><tr><th>Check</th><th>Status</th><th>Findings</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
${i18nRows ? `<h2>i18n findings</h2><table><thead><tr><th>Severity</th><th>Key</th><th>Language</th><th>Location</th></tr></thead><tbody>${i18nRows}</tbody></table>` : ''}
<p><a href="?format=json">JSON report</a></p>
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
