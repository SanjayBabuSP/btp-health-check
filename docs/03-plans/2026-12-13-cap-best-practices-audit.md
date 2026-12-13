# Implementation plan — Lighthouse-style CAP best-practices audit

- Date: 2026-12-13
- Author: opencode agent
- Status: done
- Research: `docs/02-research/2026-12-13-cap-best-practices-audit.md`

## Goal

Add `btp-health-check audit [root]`, a read-only CAP project audit that scores
the project against the SAP CAP Node.js best-practices guidance and explains
what to fix, with text, JSON, Markdown, SARIF, LLM and HTML output.

## Scope

- In scope:
  - static project discovery under a CAP root;
  - weighted categories: dependencies, security, availability, error handling,
    data correctness and project hygiene;
  - a 0–100 score with per-category scores and Lighthouse-style text/Markdown/HTML
    rendering;
  - a v1 report-envelope adapter;
  - `--fail-on`, `--min-score`, `--category`, `--format` and `--output`;
  - unit tests and CLI smoke coverage;
  - public API exports, README, API reference, audit reference, AI wiki and plan
    outcome.
- Out of scope:
  - network calls, `npm audit`, SBOM or registry lookups;
  - Cloud Foundry assessment in the same command (the existing `app`/`space`
    commands remain separate);
  - automatic code fixes or writes to the project;
  - a new npm package or a new npm bin name. The existing `btp-health-check`
    bin and `audit` subcommand are enough for `npx btp-health-check audit .`.
  - a schema v2 or a top-level `score` field in the envelope.

## Steps

- [x] Step 1 — `src/audit/types.ts`: define categories, findings, category
      results, project summary, options and report.
- [x] Step 2 — `src/audit/project.ts`: discover and read project files safely
      (package.json, lockfile, .gitignore, .cds, JS/TS, xs-app.json, mta.yaml,
      tests, CI, private config), with skip directories, size caps and relative
      paths.
- [x] Step 3 — `src/audit/checks/dependencies.ts`: `@sap/cds` presence, caret
      ranges, lockfile, lockfile tracking, CAP major, duplicate `@sap/cds` and
      Node engine support.
- [x] Step 4 — `src/audit/checks/security.ts`: helmet, CSP, CSRF (App Router and
      custom), CORS wildcard, and auth configuration.
- [x] Step 5 — `src/audit/checks/availability.ts`: health endpoint and optional
      readiness endpoint.
- [x] Step 6 — `src/audit/checks/errors.ts`: `uncaughtException` /
      `unhandledRejection`, empty/swallowed catches, and error-origin loss.
- [x] Step 7 — `src/audit/checks/data.ts`: `new Date()` informational finding,
      Decimal/Int64 JavaScript arithmetic, and custom `READ` `$count` support.
- [x] Step 8 — `src/audit/checks/hygiene.ts`: private config tracked in git,
      tests, CI and MTA presence.
- [x] Step 9 — `src/audit/score.ts`: category grouping, weighted scores,
      applicable-audit handling, overall score/status and summary counts.
- [x] Step 10 — `src/audit/scan.ts`: project detection, category filtering,
      check orchestration, duration and warnings.
- [x] Step 11 — `src/audit/render.ts`: Lighthouse-style text, Markdown and
      self-contained HTML with escaped content.
- [x] Step 12 — `src/report/adapters.ts`: `fromAuditReport` mapping to the v1
      envelope, including `data.score`, `data.categories` and `data.project`.
- [x] Step 13 — `src/cli.ts`: register `audit`, parse formats, categories and
      thresholds, emit native text/Markdown/HTML, and set exit code `1` for
      failing findings, `--fail-on warn` or `--min-score`.
- [x] Step 14 — `src/main.ts` and `scripts/verify-package.mjs`: export and verify
      `auditCapProject`, `renderAuditText`, `renderAuditMarkdown`,
      `renderAuditHtml` and the audit types.
- [x] Step 15 — `test/unit/audit.test.ts`: clean project, failing project,
      category filtering, score math, HTML escaping and non-CAP rejection.
- [x] Step 16 — `test/unit/report.test.ts` and
      `test/unit/cli-exit-codes.test.ts`: schema validation and CLI smoke tests
      for `audit --format json` and `--min-score`.
- [x] Step 17 — `docs/05-reference/AUDIT.md`: check catalog, category weights,
      scoring formula, CLI examples, output formats and limitations.
- [x] Step 18 — `README.md`, `docs/README.md`, `docs/05-reference/API.md`,
      `package.json` description/keywords and `docs/01-canonical/AI_WIKI.md`:
      document the command, exports, architecture and ledger entry.
- [x] Step 19 — run the full verification suite and tick the plan.

## Tests

- `test/unit/audit.test.ts`
  - clean CAP fixture scores 100 or near-100 and contains pass findings;
  - pinned dependencies, missing lockfile, missing helmet/CSP, disabled CSRF,
    wildcard CORS, uncaught handlers, empty catch, Decimal arithmetic, missing
    `$count`, unignored private config and missing tests produce the expected
    stable IDs/statuses;
  - category filtering removes categories and renormalises the score;
  - `--min-score`/threshold helpers and score math are deterministic;
  - HTML renderer escapes project names and finding text;
  - a directory without a CAP project throws a clear error.
- `test/unit/report.test.ts`
  - `fromAuditReport` output validates against `schema/report.v1.json`;
  - score/categories are present in `data`.
- `test/unit/cli-exit-codes.test.ts`
  - `audit test/app --format json` emits a v1 envelope with `command: "audit"`
    and a numeric `data.score`;
  - an impossible `--min-score` exits `1`;
  - an invalid score/category exits `2`.

## Verification

```bash
npm run format:check
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run test:coverage
npm run check:package
```

## Rollback

Revert the change if the audit command mutates a project, makes network calls,
breaks the v1 envelope, or if the heuristics produce false failures on the
repository's own CAP fixture. The feature is additive, so rollback is limited to
removing the `src/audit/` module, the CLI registration, the adapter/export lines
and the documentation entries.

## Outcome

Shipped `btp-health-check audit [root]` with 25 static checks across six
weighted categories, a 0–100 score, category breakdowns, stable finding IDs,
CAP docs links, fixes, next commands, and text/Markdown/JSON/SARIF/LLM/
self-contained HTML output. Added `--fail-on fail|warn|none`, `--min-score`,
`--category`, `--output`, the `fromAuditReport` v1 adapter and the
`auditCapProject` API. The scan is read-only, credential-free and network-free.

Tests: `test/unit/audit.test.ts` covers clean/failing fixtures, CSP disabled,
category filtering, score math, HTML escaping and non-CAP rejection;
`test/unit/report.test.ts` validates the envelope; `test/unit/cli-exit-codes.test.ts`
covers JSON output, `--min-score` and invalid input.

Also fixed CI stability issues exposed during verification: `buildTimeline`
now honours `options.now`, `rankRootCauses` accepts an injectable clock, the
health scan accepts an injected `memorySample`, and the release canary/publish
jobs are gated on `NPM_TRUSTED_PUBLISHING=true` until the npm trusted publisher
is configured.

Residual gaps: CSRF/CORS/Decimal/`$count` checks are static heuristics; the
audit does not run `npm audit`, inspect SBOMs or merge a deployed `app`/`space`
assessment. The check catalog and limitations are in
`docs/05-reference/AUDIT.md`.
