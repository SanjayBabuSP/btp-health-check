import type { CfTargetInfo } from '../types';
import type { ReportFinding } from '../../report/types';
import { finding } from './util';

/** Analyses the CF target for token expiry and production-looking spaces. */
export function analyzeTarget(target: CfTargetInfo): ReportFinding[] {
  const findings: ReportFinding[] = [];

  if (target.tokenExpiresInSeconds !== undefined) {
    if (target.tokenExpiresInSeconds <= 0) {
      findings.push(
        finding('fail', 'cf.target.token-expired', 'CF token expired', {
          cause: 'The Cloud Foundry access token has expired.',
          fix: 'Run `cf login` and target the org/space again.',
          next: ['cf login'],
        })
      );
    } else if (target.tokenExpiresInSeconds < 600) {
      findings.push(
        finding('warn', 'cf.target.token-expiry', 'CF token expires soon', {
          cause: `The Cloud Foundry access token expires in ${target.tokenExpiresInSeconds} seconds.`,
          fix: 'Run `cf login` before the next long-running check.',
          evidence: { expiresInSeconds: target.tokenExpiresInSeconds },
        })
      );
    }
  }

  if (!target.org || !target.space) {
    findings.push(
      finding('info', 'cf.target.no-space', 'No org/space targeted', {
        cause: 'The CF target has no organization or space.',
        fix: 'Run `cf target -o <org> -s <space>` so names resolve unambiguously.',
      })
    );
  }

  if (target.space && /(^|[-_])(prod|prd|production)([-_]|$)/i.test(target.space)) {
    findings.push(
      finding('info', 'cf.target.production-space', 'Space looks like production', {
        cause: `The targeted space is "${target.space}".`,
        fix: 'Confirm you are targeting the intended space before changing or restarting anything.',
        evidence: { space: target.space, org: target.org },
      })
    );
  }

  if (findings.length === 0) {
    findings.push(
      finding('pass', 'cf.target.healthy', 'CF target is usable', {
        cause: `${target.apiUrl ?? 'The API'} · org ${target.org ?? 'unknown'} · space ${target.space ?? 'unknown'}.`,
      })
    );
  }

  return findings;
}
